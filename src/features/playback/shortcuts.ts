import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';
import { shuttle, many } from './shuttle';

export function playbackShortcuts(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const edge = (end: boolean) =>
    go(() => {
      const l = chosen().length ? chosen() : under().slice(0, 1);
      return l.length
        ? end
          ? Math.max(...l.map((c) => ev.end(c))) - 0.001
          : Math.min(...l.map((c) => ev.start(c)))
        : null;
    });
  let stopAt: ReturnType<typeof setInterval> | undefined;
  const span = (from: number, to: number): void => {
    const p = E.page();
    if (p === null) {
      return;
    }
    clearInterval(stopAt);
    engine.runtime.setRate(1);
    B.setPlaybackTime(p, Math.max(0, from));
    B.setPlaying(p, true);
    stopAt = setInterval(() => {
      if (!B.isPlaying(p)) {
        clearInterval(stopAt);
        return;
      }
      if (B.getPlaybackTime(p) >= to - 0.02) {
        clearInterval(stopAt);
        B.setPlaying(p, false);
        B.setPlaybackTime(p, to);
      }
    }, 15);
  };
  const { on, go, chosen, under, has, act } = shortcutKit(sdk);

  act('video.playPause');
  on('play.back', () => shuttle(sdk, -1));
  on('play.stop', () => shuttle(sdk, 0));
  on('play.forward', () => shuttle(sdk, 1));
  on(
    'play.loop',
    () => {
      engine.runtime.setLoop(!engine.runtime.looping);
      sdk.invalidate();
    },
    () => has('loop'),
  );
  on(
    'step.back',
    go((t, fps) => t - 1 / fps),
  );
  on(
    'step.forward',
    go((t, fps) => t + 1 / fps),
  );
  on(
    'step.back-many',
    go((t, fps) => t - many(sdk) / fps),
  );
  on(
    'step.forward-many',
    go((t, fps) => t + many(sdk) / fps),
  );
  on(
    'go.start',
    go(() => 0),
  );
  on(
    'go.end',
    go((_, __, end) => end - 0.001),
  );
  on(
    'go.in',
    go(() => E.cuts.range?.start ?? null),
  );
  on(
    'go.out',
    go(() => E.cuts.range?.end ?? null),
  );
  on('go.clip-start', edge(false));
  on('go.clip-end', edge(true));
  on('play.in-out', () => {
    const r = E.cuts.range;
    span(r?.start ?? 0, r?.end ?? B.getDuration(E.page()!));
  });
  on('play.around', () => {
    const t = E.now();
    span(t - 2, Math.min(B.getDuration(E.page()!), t + 2));
  });
}
