/** The standard editor: a bar for what is selected, and a panel for the rest of its settings. */
import { barKit } from '../../editor/kits/bar-kit';
import { propertyControl } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { cuttingOut, isCutOut } from '../cutout';
import { fontControl } from '../text/inspector';
import LookShelf from './LookShelf.vue';

const PANEL = 'image.panel.edit';
type Kind = 'image' | 'text' | 'graphic' | 'group' | 'adjustment';

export function selectionBar(sdk: Mixframe): void {
  const { engine, ui } = sdk;
  const B = engine.block;
  const { run } = barKit(sdk);
  const one = (): number | null => {
    const [id, ...more] = B.findAllSelected();
    return id === undefined || more.length ? null : id;
  };
  const kindOf = (id: number): Kind => {
    const fill = B.supportsFill(id) ? B.getFill(id) : null;
    return fill !== null && B.getType(fill).endsWith('/image')
      ? 'image'
      : (B.getType(id).split('/').pop() as Kind);
  };
  const open = (tab?: string): void => {
    if (tab) {
      ui.setGlobalStateValue('image.edit.tab', tab);
    }
    ui.openPanel(PANEL, { position: 'left', payload: { title: 'Edit' } });
  };
  // Layers and the canvas ask for settings without knowing where this mode has them.
  ui.settingsElsewhere = (tab, section) => {
    if (section?.startsWith('fx.')) {
      // An effect has its settings under its layer, so that they and the choice of effects are both in sight.
      ui.setGlobalStateValue('layers.closed', false);
      ui.setGlobalStateValue('layers.effect', Number(section.slice(3)));
      return;
    }
    if (ui.level === 1 && one() !== null) {
      open({ color: 'adjust', effects: 'effects' }[tab]);
    }
  };

  ui.registerComponent('image.bar', ({ builder: b }) => {
    const ids = B.findAllSelected();
    const id = one();
    if (id === null) {
      b.Button('group', {
        label: 'Group',
        icon: 'group',
        variant: 'plain',
        onClick: run('selection.combine'),
      });
    } else {
      const kind = kindOf(id);
      const edit = (label: string): void =>
        b.Button('edit', {
          label,
          icon: 'adjust',
          variant: 'plain',
          isActive: ui.isPanelOpen(PANEL),
          onClick: () => (ui.isPanelOpen(PANEL) ? ui.closePanel(PANEL) : open()),
        });
      if (kind === 'image') {
        edit('Edit photo');
        b.Button('crop', {
          label: 'Crop',
          icon: 'crop',
          variant: 'plain',
          onClick: () => sdk.usePointerTool('crop'),
        });
        if (ui.hasFeature('cutout')) {
          const busy = cuttingOut(sdk, id);
          const cut = isCutOut(sdk, id);
          b.Button('cutout', {
            label: busy ?? (cut ? 'Background' : 'Cut out'),
            tooltip: busy ? 'Stop' : cut ? 'Put the background back' : 'Remove the background',
            icon: 'cutout',
            variant: 'plain',
            isActive: !!busy,
            onClick: () => sdk.actions.run('image.cutout'),
          });
        }
        b.Component('ly.img.replace.canvasMenu');
        b.Button('flip', {
          label: 'Flip',
          icon: 'flip',
          variant: 'plain',
          onClick: () => B.setFlipHorizontal(id, !B.getFlipHorizontal(id)),
        });
      } else if (kind === 'text') {
        const all = [0, B.getString(id, 'text/text').length] as const;
        fontControl(sdk, b, id, all);
        propertyControl(sdk, b, id, 'text/fontSize', { label: 'Size' });
        color(b, id);
        b.ButtonGroup('style', {
          children: () => {
            const bold = B.getTextFontWeights(id, ...all).every((w) => w === 'bold');
            const italic = B.getTextFontStyles(id, ...all).every((x) => x === 'italic');
            b.Button('bold', {
              icon: 'bold',
              tooltip: 'Bold',
              isActive: bold,
              onClick: () => B.setTextFontWeight(id, bold ? 'normal' : 'bold', ...all),
            });
            b.Button('italic', {
              icon: 'italic',
              tooltip: 'Italic',
              isActive: italic,
              onClick: () => B.setTextFontStyle(id, italic ? 'normal' : 'italic', ...all),
            });
          },
        });
        b.ButtonGroup('align', {
          children: () => {
            for (const to of ['Left', 'Center', 'Right'] as const) {
              b.Button(to, {
                icon: `align${to}`,
                tooltip: to,
                isActive: B.getEnum(id, 'text/horizontalAlignment') === to,
                onClick: () => B.setEnum(id, 'text/horizontalAlignment', to),
              });
            }
          },
        });
        edit('Style');
      } else if (kind === 'group') {
        b.Button('ungroup', {
          label: 'Ungroup',
          icon: 'group',
          variant: 'plain',
          onClick: run('selection.ungroup'),
        });
      } else {
        color(b, id);
        edit('Style');
      }
      b.Separator('more');
      b.Dropdown('opacity', {
        icon: 'layer',
        tooltip: 'Opacity',
        variant: 'plain',
        children: () => propertyControl(sdk, b, id, 'opacity', { factor: 100, step: 1 }),
      });
    }
    if (!ids.some((x) => B.isTransformLocked(x))) {
      for (const [name, icon, tooltip] of [
        ['duplicate', 'copy', 'Duplicate'],
        ['delete', 'trash', 'Delete'],
      ] as const) {
        b.Button(name, { icon, tooltip, variant: 'plain', onClick: run(`selection.${name}`) });
      }
    }
  });
  type B_ = Parameters<typeof propertyControl>[1];
  const color = (b: B_, id: number): void => {
    const fill = B.supportsFill(id) ? B.getFill(id) : null;
    if (fill !== null && B.getType(fill).endsWith('/color')) {
      propertyControl(sdk, b, fill, 'fill/color/value', { label: 'Color' });
    }
  };

  ui.registerPanel(PANEL, ({ builder: b }) => {
    const id = one();
    if (id === null) {
      return;
    }
    const kind = kindOf(id);
    const shelf = (of: 'looks' | 'effects') => (): void =>
      b.View(`${of}.${id}`, { component: LookShelf, props: { target: id, of, stack: of === 'effects' } });
    if (kind === 'image' || kind === 'group') {
      const tabs = [
        ...(kind === 'image'
          ? [
              { id: 'adjust', label: 'Adjust', children: () => sliders(b, id) },
              { id: 'looks', label: 'Filters', children: shelf('looks') },
            ]
          : []),
        { id: 'effects', label: 'Effects', children: shelf('effects') },
      ];
      const now = ui.getGlobalStateValue('image.edit.tab', 'adjust');
      b.Tabs('edit', {
        value: tabs.some((x) => x.id === now) ? now : tabs[0]!.id,
        setValue: (v) => ui.setGlobalStateValue('image.edit.tab', v),
        tabs,
      });
      return;
    }
    for (const name of kind === 'text' ? ['curve', 'stroke', 'shadow'] : ['shape', 'stroke', 'shadow']) {
      b.Component(`ly.img.inspector.${name}`);
    }
    b.Section('image.effects', { title: 'Effects', collapsed: true, children: shelf('effects') });
  });
  const sliders = (b: B_, id: number): void => {
    const e = B.getEffects(id).find((x) => B.getType(x).endsWith('effect/color'));
    if (e === undefined) {
      return;
    }
    for (const [name, label] of KNOBS) {
      propertyControl(sdk, b, e, `effect/color/${name}`, {
        label,
        ...(name === 'exposure' ? { step: 0.05 } : { factor: 100 }),
      });
    }
    b.Button('reset', { label: 'Reset', onClick: () => void sdk.edits.color(id, {}, true) });
  };
}

/** The adjustments everyone knows, and what to call them. */
export const KNOBS: [property: string, label: string][] = [
  ['exposure', 'Exposure'],
  ['contrast', 'Contrast'],
  ['highlights', 'Highlights'],
  ['shadows', 'Shadows'],
  ['temperature', 'Warmth'],
  ['tint', 'Tint'],
  ['saturation', 'Saturation'],
  ['vibrance', 'Vibrance'],
];
