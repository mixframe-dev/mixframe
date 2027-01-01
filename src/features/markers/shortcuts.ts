import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';
import { markAt } from '../timeline/marks';

export function markersShortcuts(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const clear = (side: 'start' | 'end') => (): void => {
    const r = E.cuts.range;
    if (!r) {
      return;
    }
    const p = engine.scene.getCurrentPage()!;
    E.cuts.range = r.open
      ? r.open === side
        ? r
        : null
      : side === 'start'
        ? { start: 0, end: r.end, open: 'start' }
        : { start: r.start, end: B.getDuration(p), open: 'end' };
    engine.editor.addUndoStep();
  };
  const { on, step, has, chosen, some, ranged, go, cmd } = shortcutKit(sdk);

  cmd('timeline.mark-in', ranged);
  cmd('timeline.mark-out', ranged);
  cmd('timeline.clear-range', ranged);
  on(
    'marker.add',
    () => markAt(sdk, E.now()),
    () => has('markers'),
  );
  on(
    'mark.clip',
    () => {
      const now = E.now();
      const ids = B.findAllSelected();
      const under = ids.length
        ? ids
        : E.cuts
            .tracks()
            .reverse()
            .flatMap((t) => E.cuts.clips(t))
            .filter((c) => ev.isActive(c, now))
            .slice(0, 1);
      if (under.length) {
        E.cuts.range = {
          start: Math.min(...under.map((c) => ev.start(c))),
          end: Math.max(...under.map((c) => ev.end(c))),
        };
        engine.editor.addUndoStep();
      }
    },
    ranged,
  );
  on('mark.clear-in', clear('start'), ranged);
  on('mark.clear-out', clear('end'), ranged);
  on(
    'marker.next',
    go(
      (t) =>
        engine.scene
          .getMarkers()
          .map((m) => m.time)
          .filter((m) => m > t + 0.002)
          .sort((a, b) => a - b)[0] ?? null,
    ),
    () => has('markers'),
  );
  on(
    'marker.previous',
    go(
      (t) =>
        engine.scene
          .getMarkers()
          .map((m) => m.time)
          .filter((m) => m < t - 0.002)
          .sort((a, b) => b - a)[0] ?? null,
    ),
    () => has('markers'),
  );
  on(
    'mark.selection',
    step(() => {
      const l = chosen();
      if (l.length) {
        E.cuts.range = {
          start: Math.min(...l.map((c) => ev.start(c))),
          end: Math.max(...l.map((c) => ev.end(c))),
        };
      }
    }),
    () => some() && ranged(),
  );
  on(
    'marker.clear',
    step(() => {
      const l = engine.scene.getMarkers();
      const near = l.reduce<number>(
        (best, m, i) =>
          Math.abs(m.time - E.now()) < 0.25 &&
          (best < 0 || Math.abs(m.time - E.now()) < Math.abs(l[best]!.time - E.now()))
            ? i
            : best,
        -1,
      );
      if (near >= 0) {
        engine.scene.setMarkers(l.filter((_, i) => i !== near));
      }
    }),
    () => has('markers'),
  );
  on(
    'marker.clear-all',
    step(() => engine.scene.setMarkers([])),
    () => has('markers'),
  );
}
