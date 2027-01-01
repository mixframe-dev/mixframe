import { EngineError } from '../../core/errors';
import type { EditorFeature } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import type { KeyId } from '../../editor/state/keymap';
import { shortcutKit } from '../../editor/kits/shortcut-kit';
import { Area, type How, pen } from './area';
import AreaLines from './AreaLines.vue';
import { Brush, type BrushTool } from './brush';
import StepsPanel from './StepsPanel.vue';
import styles from './styles.css?inline';
import { PIXEL_TOOLS, paintingTools } from './tools';

declare module '../../editor/feature' {
  interface FeatureServices {
    /** The selected part of the picture. */
    area: Area;
    /** Painting, erasing and retouching. */
    brush: Brush;
  }
}
const on = ({ ui }: Mixframe): boolean => ui.hasFeature('painting') && !ui.model.phone;
const stepsOpen = ({ ui }: Mixframe): boolean => ui.getGlobalStateValue('steps.open', false);
const HOW = { type: 'string', enum: ['new', 'add', 'subtract', 'intersect'], default: 'new' } as const;

/** Working on pixels: selecting an area, painting, retouching, and the steps so far. */
export const paintingFeature: EditorFeature = {
  id: 'painting',
  styles,
  tools: paintingTools,
  services: { area: (sdk) => new Area(sdk), brush: (sdk) => new Brush(sdk) },
  regions: {
    windows: {
      component: AreaLines,
      props: (sdk) => {
        sdk.watchDocument();
        return on(sdk) && (PIXEL_TOOLS.has(sdk.pointerTool) || sdk.area.exists) ? {} : null;
      },
    },
    'right-column': {
      component: StepsPanel,
      props: (sdk) => (on(sdk) && stepsOpen(sdk) ? {} : null),
      tab: {
        id: 'steps',
        label: 'History',
        icon: 'undo',
        fits: on,
        isOpen: stepsOpen,
        toggle: (sdk) => sdk.ui.setGlobalStateValue('steps.open', !stepsOpen(sdk)),
      },
    },
  },
  setup(sdk) {
    const { engine, area, brush, commands, shortcuts, ui } = sdk;
    const { block, scene } = engine;
    const one = (): number | null => {
      const [id, ...more] = block.findAllSelected();
      return id === undefined || more.length ? null : id;
    };
    /** The layer a command is about: the selected one, or the picture in front. */
    const layerOf = (layer?: number): number => {
      const page = scene.getCurrentPage();
      const id =
        layer ??
        one() ??
        (page === null ? undefined : [...block.getChildren(page)].reverse().find((c) => brush.isPicture(c)));
      if (id === undefined || !block.isValid(id)) {
        throw new EngineError('Select a layer first');
      }
      return id;
    };
    const need = (): void => {
      if (!area.exists) {
        throw new EngineError('Select an area first');
      }
    };
    const number = { type: 'number' } as const;
    const layer = {
      type: 'integer',
      description: 'Default: the selected layer, or the picture in front',
    } as const;
    const enabled = (): boolean | string => scene.getCurrentPage() !== null || 'There is no picture yet';
    const add = (
      id: string,
      title: string,
      description: string,
      params: Record<string, unknown>,
      run: (params: any) => unknown,
      required?: string[],
    ): void => {
      commands.register({
        id,
        title,
        category: id.split('.')[0]!,
        description,
        params: params as never,
        ...(required ? { required } : {}),
        enabled,
        run,
      });
    };

    add(
      'area.rectangle',
      'Select a rectangle',
      'Selects a part of the page, in page units. What is done next, such as area.mask, area.fill or layer.adjust followed by area.mask, is only about that part.',
      { x: number, y: number, width: number, height: number, how: HOW },
      ({ x, y, width, height, how }: { x: number; y: number; width: number; height: number; how?: How }) =>
        area.draw((g) => g.fillRect(x, y, width, height), how),
      ['x', 'y', 'width', 'height'],
    );
    add(
      'area.oval',
      'Select an oval',
      'Selects the oval that fits in a rectangle, in page units.',
      { x: number, y: number, width: number, height: number, how: HOW },
      ({ x, y, width, height, how }: { x: number; y: number; width: number; height: number; how?: How }) =>
        area.draw((g) => {
          g.beginPath();
          g.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
          g.fill();
        }, how),
      ['x', 'y', 'width', 'height'],
    );
    add(
      'area.color',
      'Select by color',
      'Selects what has the color of a point on the page, like a magic wand.',
      {
        x: number,
        y: number,
        tolerance: { type: 'number', minimum: 0, maximum: 255, default: 32 },
        joined: { type: 'boolean', default: true, description: 'Only what touches the point' },
        how: HOW,
      },
      ({
        x,
        y,
        tolerance = 32,
        joined = true,
        how,
      }: {
        x: number;
        y: number;
        tolerance?: number;
        joined?: boolean;
        how?: How;
      }) => area.like(x, y, tolerance, joined, how),
      ['x', 'y'],
    );
    add(
      'area.subject',
      'Select the subject',
      'Selects the person or thing the picture is about.',
      { how: HOW },
      ({ how }: { how?: How }) => area.subject(how),
    );
    add('area.all', 'Select the whole page', '', {}, () => area.all());
    add('area.none', 'Deselect the area', '', {}, () => area.clear());
    add('area.invert', 'Invert the selected area', 'Selects everything but the area.', {}, () =>
      area.invert(),
    );
    add(
      'area.mask',
      'Mask a layer',
      'Shows a layer only in the selected area. Without an area, adds a mask to paint on. Nothing is lost.',
      { layer },
      async ({ layer }: { layer?: number }) => {
        const id = layerOf(layer);
        if (!block.supportsModifiers(id)) {
          throw new EngineError('This layer can’t have a mask');
        }
        const mask = await brush.maskOf(id, area.exists ? area.over(id) : undefined);
        engine.store.select([id]);
        area.clear();
        brush.mask = mask;
        return mask;
      },
    );
    add(
      'area.fill',
      'Fill the selected area',
      'Fills the area with a color, on a layer of its own. Returns the layer.',
      { color: { type: 'string', description: 'Such as #ff3b30. Default: the color of the brush' } },
      async ({ color }: { color?: string }) => {
        need();
        const page = scene.getCurrentPage()!;
        const cut = area.over(page);
        const g = pen(cut);
        const { r, g: green, b } = brush.settings.color;
        g.globalCompositeOperation = 'source-in';
        g.fillStyle = color ?? `rgb(${[r, green, b].map((v) => Math.round(v * 255)).join()})`;
        g.fillRect(0, 0, cut.width, cut.height);
        const id = await brush.layer(one(), cut);
        block.setName(id, 'Fill');
        return id;
      },
    );
    add(
      'area.copy',
      'Copy the area to a layer',
      'Puts what a picture shows in the area on a new layer above it. Returns the layer.',
      { layer },
      async ({ layer }: { layer?: number }) => {
        need();
        const id = layerOf(layer);
        if (!brush.isPicture(id)) {
          throw new EngineError('Select a picture first');
        }
        return brush.lift(id);
      },
    );
    add(
      'area.erase',
      'Erase the area',
      'Takes the area out of a layer. A photo keeps what is there, behind a mask.',
      { layer },
      async ({ layer }: { layer?: number }) => {
        need();
        const id = layerOf(layer);
        await brush.erase(id, area.over(id));
      },
    );
    add(
      'area.heal',
      'Remove what is in the area',
      'Covers the area of a picture with what is around it. Best for spots and small things on an even background.',
      { layer },
      async ({ layer }: { layer?: number }) => {
        need();
        await brush.healArea(layerOf(layer));
        area.clear();
      },
    );
    const stroke = async (tool: BrushTool, points: [number, number][], size?: number): Promise<void> => {
      const before = brush.settings;
      brush.set(size === undefined ? {} : { size });
      try {
        const s = brush.stroke(tool);
        points.forEach((p) => s.add(p));
        await s.end();
      } finally {
        brush.set(before);
      }
    };
    add(
      'brush.stroke',
      'Paint a stroke',
      'Uses a brush along points on the page: brush paints on its own layer, eraser hides, heal removes spots, dodge lightens and burn darkens.',
      {
        tool: { type: 'string', enum: ['brush', 'eraser', 'heal', 'dodge', 'burn'] },
        points: {
          type: 'array',
          items: { type: 'array', items: { type: 'number' } },
          description: '[[x, y], …] in page units',
        },
        size: { type: 'number', minimum: 1 },
      },
      ({ tool, points, size }: { tool: BrushTool; points: [number, number][]; size?: number }) =>
        stroke(tool, points, size),
      ['tool', 'points'],
    );

    const { on: key } = shortcutKit(sdk);
    const has = (): boolean => ui.hasFeature('painting');
    const resize = (by: number) => (): void =>
      brush.set({
        size: Math.max(1, Math.min(400, Math.round(brush.settings.size * by + Math.sign(by - 1)))),
      });
    key('brush.smaller', resize(1 / 1.2), has);
    key('brush.larger', resize(1.2), has);
    key(
      'brush.swap',
      () => brush.set({ hide: !brush.settings.hide }),
      () => has() && brush.mask !== null,
    );
    key('area.invert', () => commands.run('area.invert'), has);
    key(
      'area.fill',
      () => commands.run('area.fill'),
      () => has() && area.exists,
    );
    // With an area selected these keys are about the area.
    const instead = (id: KeyId, command: string): void => {
      const usual = shortcuts.runs.get(id);
      key(
        id,
        () => (has() && area.exists ? commands.run(command) : usual?.run()),
        () => (has() && area.exists) || (usual?.when?.() ?? true),
      );
    };
    instead('selection.deselect', 'area.none');
    instead('selection.delete', 'area.erase');
    instead('selection.duplicate', 'area.copy');

    // A mask is only painted on while its layer is selected.
    return engine.store.on('selection', () => {
      const mask = brush.mask;
      const id = one();
      if (mask !== null && (id === null || !sdk.edits.masks.list(id).includes(mask))) {
        brush.mask = null;
      }
    });
  },
};
