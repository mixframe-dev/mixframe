import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';

export function viewerActions(sdk: Mixframe): void {
  const { engine } = sdk;
  const B = engine.block;
  const { a, page } = actionKit(sdk);

  a('zoom.in', () => engine.scene.setZoomLevel(engine.scene.getZoomLevel() * 1.25));
  a('zoom.out', () => engine.scene.setZoomLevel(engine.scene.getZoomLevel() / 1.25));
  a('zoom.toPage', () => engine.scene.zoomToBlock(page()));
  a('zoom.toFit', () => engine.scene.zoomToBlock(page()));
  a('zoom.toLevel', (n: number) => engine.scene.setZoomLevel(n));
  a('toggleUserInterfaceVisibility', () =>
    sdk.ui.setGlobalStateValue('nle.interface', !sdk.ui.getGlobalStateValue('nle.interface', true)),
  );
  a('preview', () => {
    const next = !sdk.ui.getGlobalStateValue('nle.preview', false);
    const p = page();
    sdk.ui.setGlobalStateValue('nle.preview', next);
    if (next) {
      engine.store.select([]);
      B.setPlaybackTime(p, 0);
    }
    B.setPlaying(p, next);
  });
}
