import type { Mixframe } from '../../editor/sdk';

/** J, K and L: each press goes faster, the other direction slows down first. */
export function shuttle(sdk: Mixframe, way: -1 | 0 | 1): void {
  const { engine } = sdk;
  const p = engine.scene.getCurrentPage();
  if (p === null) {
    return;
  }
  const playing = engine.block.isPlaying(p);
  const now = playing ? engine.runtime.rate : 0;
  if (way === 0) {
    engine.block.setPlaying(p, false);
    engine.runtime.setRate(1);
    return;
  }
  const next =
    Math.sign(now) === way
      ? Math.sign(now) * Math.min(8, Math.abs(now) * 2)
      : Math.abs(now) > 1
        ? now / 2
        : way;
  engine.runtime.setRate(next);
  if (!playing) {
    engine.block.setPlaying(p, true);
  }
}

/** How far the bigger steps go: Final Cut and Avid move ten frames, Premiere five. */
export const many = (sdk: Mixframe): number => (sdk.shortcuts.getPreset() === 'premiere' ? 5 : 10);
