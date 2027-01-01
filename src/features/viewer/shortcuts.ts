import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';
import type { KeyId } from '../../editor/state/keymap';
import { OVERLAYS, overlay, viewerOf } from './overlays';

export function viewerShortcuts(sdk: Mixframe): void {
  const { ui } = sdk;
  const { on, has } = shortcutKit(sdk);

  for (const { id, needs } of sdk.product.features.flatMap((f) => f.tools ?? [])) {
    on(
      `tool.${id}` as KeyId,
      () => sdk.usePointerTool(id),
      () => !needs || has(needs),
    );
  }
  for (const [o] of OVERLAYS) {
    on(
      `overlay.${o}`,
      () => overlay(sdk, viewerOf(sdk), o),
      () => has('overlays') && !ui.model.phone,
    );
  }
  on('zoom.in', () => sdk.actions.run('zoom.in'));
  on('zoom.out', () => sdk.actions.run('zoom.out'));
  on('zoom.toFit', () => sdk.actions.run('zoom.toFit'));
  on('zoom.actual', () => sdk.actions.run('zoom.toLevel', 1));
  on(
    'preview',
    () => sdk.actions.run('preview'),
    () => has('preview'),
  );
}
