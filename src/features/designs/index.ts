import { addShelf, asset } from '../../editor/library';
import { svgAddress } from '../../editor/components/svg';
import type { EditorFeature } from '../../editor/feature';
import { EngineError } from '../../core/errors';
import { EMPTY, frame, layOut, sticker } from './apply';
import DesignShelf from './DesignShelf.vue';
import { DESIGNS } from './designs';
import { FACES } from './faces';
import { STICKERS, type StickerId } from './stickers';
import styles from './styles.css?inline';

const drawn = (path: string, fill: string): string =>
  svgAddress(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-14 -14 128 128"><path fill-rule="evenodd" fill="${fill}" d="${path}"/></svg>`,
  );
const FRAMES: [id: string, label: string, mask: StickerId | 'circle' | null, path: string][] = [
  ['circle', 'Circle', 'circle', 'M50 0A50 50 0 1 0 50 100A50 50 0 1 0 50 0Z'],
  ['rounded', 'Rounded', null, 'M16 0H84Q100 0 100 16V84Q100 100 84 100H16Q0 100 0 84V16Q0 0 16 0Z'],
  ...(['arch', 'blob', 'scallop', 'heart', 'flower'] as const).map(
    (id): [string, string, StickerId, string] => [id, STICKERS[id][0], id, STICKERS[id][1]],
  ),
];

/** Designs to start from, stickers, and frames for photos. */
export const designsFeature: EditorFeature = {
  id: 'designs',
  styles,
  stock(sdk) {
    const { engine } = sdk;
    const { block: B, scene } = engine;
    /** In the middle of the page, at a size that shows. */
    const put = (id: number, share: number): number => {
      const page = scene.getCurrentPage()!;
      B.appendChild(page, id);
      const side = Math.min(B.getWidth(page), B.getHeight(page)) * share;
      B.setSize(id, side, side);
      B.setPosition(id, (B.getWidth(page) - side) / 2, (B.getHeight(page) - side) / 2);
      return id;
    };
    addShelf(
      sdk,
      'image.stickers',
      Object.entries(STICKERS).map(([id, [label, path]]) =>
        asset(`sticker-${id}`, label, null, 'shape', { sticker: id }, { thumbUri: drawn(path, '#ffd21f') }),
      ),
      async (a) =>
        put(sticker(engine, (a.payload as unknown as { sticker: StickerId }).sticker, '#ffd21f'), 0.28),
    );
    addShelf(
      sdk,
      'image.frames',
      FRAMES.map(([id, label, mask, path]) =>
        asset(`frame-${id}`, label, null, 'shape', { mask }, { thumbUri: drawn(path, '#b9bfd0') }),
      ),
      async (a) => {
        const { mask } = a.payload as unknown as { mask: StickerId | 'circle' | null };
        return put(frame(engine, EMPTY, mask ?? undefined, 60), 0.45);
      },
    );
  },
  setup(sdk) {
    const { ui, engine } = sdk;
    for (const [id, title] of [
      ['image.stickers', 'Stickers'],
      ['image.frames', 'Frames'],
    ] as const) {
      ui.addAssetLibraryEntry({ id, sourceIds: [id], title, icon: 'shapes', gridColumns: 3 });
    }
    const known = ui.getGlobalStateValue<{ name: string }[]>('typefaces', []);
    ui.setGlobalStateValue('typefaces', [
      ...known,
      ...Object.values(FACES).filter((f) => f.fonts.length && !known.some((k) => k.name === f.name)),
    ]);
    ui.registerPanel('image.panel.designs', ({ builder: b }) =>
      b.View('designs', { component: DesignShelf, props: {} }),
    );
    ui.registerComponent('image.designs.dock', ({ builder: b }) => {
      const open = ui.isPanelOpen('image.panel.designs');
      b.Button('designs', {
        icon: 'template',
        label: 'Templates',
        isActive: open,
        variant: 'plain',
        onClick: () =>
          open
            ? ui.closePanel('image.panel.designs')
            : ui.openPanel('image.panel.designs', { position: 'left', payload: { title: 'Templates' } }),
      });
    });
    sdk.commands.register([
      {
        id: 'design.list',
        title: 'List the templates',
        category: 'design',
        readOnly: true,
        hidden: true,
        run: () =>
          DESIGNS.map(({ id, label, group, width, height }) => ({ id, label, group, width, height })),
      },
      {
        id: 'design.apply',
        title: 'Use a template',
        category: 'design',
        description:
          'Lays a template out on the open page, in place of what is there. The picture that is open goes into its photos. Its layers can then be changed like any others.',
        params: { design: { type: 'string', enum: DESIGNS.map((d) => d.id) } },
        required: ['design'],
        run: async ({ design }: { design: string }) => {
          const found = DESIGNS.find((d) => d.id === design);
          if (!found) {
            throw new EngineError(`There is no template "${design}"`);
          }
          if (engine.scene.getCurrentPage() === null) {
            await sdk.createDesignScene({ width: found.width, height: found.height });
          }
          engine.store.select([]);
          layOut(engine, found, engine.scene.getCurrentPage()!);
          await sdk.actions.run('zoom.toFit');
        },
      },
    ]);
  },
};
