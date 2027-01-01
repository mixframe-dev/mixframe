import type { EditorFeature } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import { EngineError } from '../../core/errors';
import { rgb } from '../../editor/library';
import type { Color, DesignBlockId } from '../../scene/document/types';
import { FACES } from '../designs/faces';
import BrandPanel from './BrandPanel.vue';
import styles from './styles.css?inline';

type Id = DesignBlockId;
/** What makes a design look like it comes from one place. */
export interface BrandKit {
  colors: string[];
  /** Names of typefaces, for what is large and for the rest. */
  heading?: string;
  body?: string;
  logo?: string;
}
declare module '../../editor/feature' {
  interface FeatureServices {
    brand: Brand;
  }
}
const hex = (c: Color): string =>
  `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
/** How far a color is from gray. */
const chroma = (c: Color): number => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);

export class Brand {
  constructor(private readonly sdk: Mixframe) {}
  get kit(): BrandKit {
    return this.sdk.ui.getGlobalStateValue<BrandKit>('brand', { colors: [] });
  }

  set(change: Partial<BrandKit>): void {
    const next = { ...this.kit, ...change };
    this.sdk.ui.setGlobalStateValue('brand', next);
    try {
      localStorage.setItem(this.sdk.nameInStorage('brand'), JSON.stringify(next));
    } catch {
      /* Kept for as long as the page is open. */
    }
  }

  load(): void {
    try {
      const kept = localStorage.getItem(this.sdk.nameInStorage('brand'));
      if (kept) {
        this.sdk.ui.setGlobalStateValue('brand', JSON.parse(kept) as BrandKit);
      }
    } catch {
      /* Starts empty. */
    }
  }

  private everything(parent: Id): Id[] {
    const { block } = this.sdk.engine;
    return block.getChildren(parent).flatMap((id) => [id, ...this.everything(id)]);
  }

  /** Paints what is selected, or the page. */
  paint(color: string): void {
    const { block: B, scene } = this.sdk.engine;
    const c = rgb(color);
    const page = scene.getCurrentPage();
    const chosen = B.findAllSelected().filter((id) => B.supportsFill(id));
    for (const id of chosen.length ? chosen : page === null ? [] : [page]) {
      const fill = B.getFill(id);
      if (fill !== null && B.getType(fill).endsWith('/color')) {
        B.setFillSolidColor(id, c.r, c.g, c.b, 1);
      }
    }
  }

  /** Gives a page the colors and typefaces of the kit. Black, white and gray stay. */
  apply(page: Id): void {
    const { block: B } = this.sdk.engine;
    const { colors, heading, body } = this.kit;
    const all = [page, ...this.everything(page)];
    if (colors.length) {
      const uses = new Map<string, { area: number; ids: Id[] }>();
      for (const id of all) {
        const fill = B.supportsFill(id) ? B.getFill(id) : null;
        if (fill === null || !B.getType(fill).endsWith('/color')) {
          continue;
        }
        const c = B.getColor(fill, 'fill/color/value') as Color;
        if (chroma(c) < 0.12) {
          continue;
        }
        const use = uses.get(hex(c)) ?? { area: 0, ids: [] };
        use.ids.push(id);
        use.area += id === page ? 1e9 : B.getFrameWidth(id) * B.getFrameHeight(id);
        uses.set(hex(c), use);
      }
      [...uses.values()]
        .sort((a, b) => b.area - a.area)
        .forEach(({ ids }, i) => {
          const c = rgb(colors[i % colors.length]!);
          ids.forEach((id) => B.setFillSolidColor(id, c.r, c.g, c.b, 1));
        });
    }
    const texts = all.filter((id) => B.getType(id).endsWith('/text'));
    const largest = Math.max(...texts.map((id) => B.getFloat(id, 'text/fontSize')), 0);
    for (const id of texts) {
      const name = B.getFloat(id, 'text/fontSize') > largest * 0.55 ? heading : body;
      const face = name && this.faces().find((f) => f.name === name);
      if (face) {
        const before = B.getFrameHeight(id);
        B.setTypeface(id, JSON.parse(JSON.stringify(face)));
        // A wider typeface gets smaller rather than taking another line.
        for (let i = 0; i < 24 && B.getFrameHeight(id) > before * 1.2; i++) {
          B.setTextFontSize(id, B.getFloat(id, 'text/fontSize') * 0.95);
        }
      }
    }
  }

  faces(): { name: string }[] {
    const added = this.sdk.ui.getGlobalStateValue<{ name: string }[]>('typefaces', []);
    return [...added, ...Object.values(FACES).filter((f) => !added.some((a) => a.name === f.name))];
  }
}

/** The logo, colors and typefaces of a brand, a click away. */
export const brandFeature: EditorFeature = {
  id: 'brand',
  styles,
  services: { brand: (sdk) => new Brand(sdk) },
  setup(sdk) {
    const { ui, engine, brand } = sdk;
    brand.load();
    ui.registerPanel('image.panel.brand', ({ builder: b }) =>
      b.View('brand', { component: BrandPanel, props: {} }),
    );
    ui.registerComponent('image.brand.dock', ({ builder: b }) => {
      if (!ui.hasFeature('brand')) {
        return;
      }
      const open = ui.isPanelOpen('image.panel.brand');
      b.Button('brand', {
        icon: 'flag',
        label: 'Brand',
        isActive: open,
        variant: 'plain',
        onClick: () =>
          open
            ? ui.closePanel('image.panel.brand')
            : ui.openPanel('image.panel.brand', { position: 'left', payload: { title: 'Brand' } }),
      });
    });
    sdk.commands.register([
      {
        id: 'brand.get',
        title: 'Read the brand kit',
        category: 'brand',
        readOnly: true,
        hidden: true,
        run: () => brand.kit,
      },
      {
        id: 'brand.set',
        title: 'Change the brand kit',
        category: 'brand',
        hidden: true,
        params: {
          colors: { type: 'array', items: { type: 'string', description: 'Such as #1d38e8' } },
          heading: { type: 'string', enum: brand.faces().map((f) => f.name) },
          body: { type: 'string', enum: brand.faces().map((f) => f.name) },
        },
        run: (change: Partial<BrandKit>) => brand.set(change),
      },
      {
        id: 'brand.apply',
        title: 'Use the brand on this page',
        category: 'brand',
        description: 'Changes the colors and typefaces of the open page to those of the brand kit.',
        run: () => {
          const page = engine.scene.getCurrentPage();
          if (page === null) {
            throw new EngineError('There is no page');
          }
          brand.apply(page);
        },
      },
    ]);
  },
};
