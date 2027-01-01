import { barKit } from '../../editor/kits/bar-kit';
import { propertyControl } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { propertiesOf } from '../../scene/document/schema';

export function photoControls(sdk: Mixframe): void {
  const { engine, ui } = sdk;
  const B = engine.block;
  const { button, run } = barKit(sdk);

  button('image.open.navigationBar', () => ({
    label: sdk.ui.model.phone ? undefined : 'Open',
    tooltip: 'Open a picture',
    icon: 'upload',
    onClick: run('image.open'),
  }));
  // Simple and Standard have the effects with what is selected.
  ui.registerComponent('image.effects.dock', ({ builder: b }) => {
    const id = 'ly.img.panel.assetLibrary';
    const payload = { key: 'effects', entries: ['ly.img.effect'], title: 'Effects' };
    const open = ui.isPanelOpen(id, { payload: { key: 'effects' } });
    if (ui.level === 2 && ui.hasFeature('effects')) {
      b.Button('effects', {
        icon: 'effects',
        label: 'Effects',
        isActive: open,
        variant: 'plain',
        onClick: () => (open ? ui.closePanel(id) : ui.openPanel(id, { position: 'left', payload })),
      });
    }
  });

  // --- the simple editor's trays ---
  const target = (): number | null => {
    const s = B.findAllSelected();
    return s.length === 1 ? s[0]! : null;
  };
  ui.registerComponent('image.tray.adjust', ({ builder: b }) => {
    const id = target();
    const e = id === null ? undefined : B.getEffects(id).find((x) => B.getType(x).endsWith('effect/color'));
    if (e !== undefined) {
      const knob = ui.getGlobalStateValue('image.knob', 'exposure');
      propertyControl(
        sdk,
        b,
        e,
        `effect/color/${knob}`,
        knob === 'exposure' ? { step: 0.05 } : { factor: 100 },
      );
    }
  });
  ui.registerComponent('image.tray.effect', ({ builder: b }) => {
    const id = target();
    const e = id === null ? undefined : lastEffect(sdk, id);
    if (e === undefined) {
      return;
    }
    for (const k of Object.keys(propertiesOf(B.getType(e).slice(13)))) {
      if (k !== 'effect/enabled') {
        propertyControl(sdk, b, e, k);
      }
    }
  });
  ui.registerComponent('image.tray.color', ({ builder: b }) => {
    const id = target();
    const fill = id !== null && B.supportsFill(id) ? B.getFill(id) : null;
    if (fill !== null && B.getType(fill).endsWith('/color')) {
      propertyControl(sdk, b, fill, 'fill/color/value', { label: 'Color' });
    }
    if (id !== null) {
      propertyControl(sdk, b, id, 'opacity', { factor: 100, step: 1 });
    }
  });
}

/** The effect that works on top, leaving out the color correction. */
export function lastEffect(sdk: Mixframe, id: number): number | undefined {
  const { block } = sdk.engine;
  return block
    .getEffects(id)
    .filter((e) => !block.getType(e).endsWith('effect/color'))
    .at(-1);
}
