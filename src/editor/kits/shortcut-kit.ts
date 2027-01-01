import { perEditor } from '../per-editor';
import { report } from '../components/builder';
import type { KeyId } from '../state/keymap';
import type { Feature } from '../state/presets';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

/** What shortcuts of several features share. */
export const shortcutKit = perEditor((sdk) => {
  const { engine, edits: E, ui } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const has = (f: Feature): boolean => ui.hasFeature(f);
  const some = (): boolean => B.findAllSelected().length > 0;
  const sourced = (): boolean => !!ui.getGlobalStateValue('nle.source', null);
  const ranged = (): boolean => has('ranges') || sourced();
  const on = (id: KeyId, run: () => unknown, when?: () => boolean): void =>
    void sdk.shortcuts.runs.set(id, {
      when,
      run: async () => {
        try {
          await run();
        } catch (e) {
          report(sdk, e);
        }
      },
    });
  const act = (id: KeyId, when?: () => boolean): void =>
    on(
      id,
      async () => {
        await sdk.actions.run(id);
        engine.editor.addUndoStep();
      },
      when,
    );
  const cmd = (id: KeyId, when?: () => boolean): void => on(id, () => sdk.commands.run(id), when);
  const go = (move: (time: number, fps: number, end: number) => number | null) => (): void => {
    const p = engine.scene.getCurrentPage();
    if (p === null) {
      return;
    }
    const end = B.getDuration(p);
    B.setPlaying(p, false);
    const to = move(B.getPlaybackTime(p), B.getFloat(engine.scene.get()!, 'scene/frameRate'), end);
    if (to !== null) {
      B.setPlaybackTime(p, Math.min(end, Math.max(0, to)));
    }
  };
  const step = (f: () => void) => (): void => {
    f();
    engine.editor.addUndoStep();
  };
  const chosen = (): Id[] => B.findAllSelected();
  const under = (): Id[] =>
    E.cuts
      .tracks()
      .reverse()
      .flatMap((t) => E.cuts.clips(t))
      .filter((c) => ev.isActive(c, E.now()));
  return { has, some, sourced, ranged, on, act, cmd, go, step, chosen, under };
});
