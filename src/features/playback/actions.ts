import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';

export function playbackActions(sdk: Mixframe): void {
  const { engine } = sdk;
  const B = engine.block;
  const { a, page } = actionKit(sdk);

  a('video.playPause', () => {
    const p = page();
    if (!B.isPlaying(p) && engine.runtime.rate !== 1) {
      engine.runtime.setRate(1);
    }
    if (!B.isPlaying(p) && B.getPlaybackTime(p) >= B.getDuration(p) - 0.03) {
      B.setPlaybackTime(p, 0);
    }
    B.setPlaying(p, !B.isPlaying(p));
  });
}
