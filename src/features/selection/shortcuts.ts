import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';
import { many } from '../playback/shuttle';
import { picked } from '../../editor/state/picked-cut';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function selectionShortcuts(sdk: Mixframe): void {
  const { engine, edits: E, ui } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const hop = (by: 1 | -1) => (): void => {
    const l = E.cuts.tracks().filter((t) => B.getBool(t, 'selectionEnabled'));
    const ids = chosen();
    const sound = (c: Id): boolean => B.getType(c).endsWith('/audio');
    for (const c of ids.filter((x) => !sound(x)).length ? ids.filter((x) => !sound(x)) : ids) {
      const kind = sound(c) ? 'audio' : 'video';
      const mine = l.filter((t) => B.trackKind(t) === kind);
      const at = mine.indexOf(B.getParent(c)!);
      const to = mine[at + by];
      const start = ev.start(c);
      const t =
        to !== undefined && E.free(to, start, ev.end(c), c)
          ? to
          : by > 0 && to === undefined
            ? E.newTrack()
            : null;
      if (t === null) {
        ui.showNotification(to === undefined ? 'There is no track there' : 'There is no room on that track');
        continue;
      }
      B.appendChild(t, c);
      E.startAt(c, start);
    }
    E.tidy();
    engine.editor.addUndoStep();
  };
  const walk = (by: 1 | -1) => (): void => {
    const c = chosen()[0] ?? under()[0];
    if (c === undefined) {
      return;
    }
    const l = E.cuts.clips(B.getParent(c)!);
    const to = l[l.indexOf(c) + by];
    if (to !== undefined) {
      engine.store.select(E.cuts.family(to));
      B.setPlaybackTime(E.page()!, ev.start(to));
    }
  };
  const nudge = (frames: () => number) => async (): Promise<void> => {
    const by = frames() / B.getFloat(engine.scene.get()!, 'scene/frameRate');
    const ids = B.findAllSelected().sort((a, b) => (ev.start(a) - ev.start(b)) * -Math.sign(by));
    for (const id of ids) {
      if (!ids.some((x) => x !== id && ids.indexOf(x) < ids.indexOf(id) && E.cuts.linked(id).includes(x))) {
        await sdk.commands.run('clip.move', { clip: id, start: Math.max(0, ev.start(id) + by) });
      }
    }
  };
  const { act, some, on, cmd, has, chosen, under, step } = shortcutKit(sdk);

  on('nudge.up', hop(1), some);
  on('nudge.down', hop(-1), some);
  on(
    'paste.insert',
    step(() => {
      const l = E.pasteInsert();
      if (l.length) {
        engine.store.select(l);
      }
    }),
    () => E.copied,
  );
  on('selection.at-playhead', () => {
    const c = under()[0];
    if (c !== undefined) {
      engine.store.select(E.cuts.family(c));
    }
  });
  on('selection.next', walk(1));
  on('selection.previous', walk(-1));
  on(
    'nudge.left',
    nudge(() => -1),
    some,
  );
  on(
    'nudge.right',
    nudge(() => 1),
    some,
  );
  on(
    'nudge.left-many',
    nudge(() => -many(sdk)),
    some,
  );
  on(
    'nudge.right-many',
    nudge(() => many(sdk)),
    some,
  );
  act('selection.delete', () => some() || picked(sdk) !== null || !!ui.getGlobalStateValue('nle.gap', null));
  act('selection.group', () => has('grouping'));
  act('selection.ungroup', () => has('grouping'));
  act('selection.link', () => some() && has('linking'));
  cmd('clip.nest', () => some() && has('nesting'));
  act('selection.duplicate', some);
  act('copy', some);
  on(
    'cut',
    async () => {
      await sdk.actions.run('copy');
      await sdk.actions.run('selection.delete');
      engine.editor.addUndoStep();
    },
    some,
  );
  act('paste');
  act('paste.attributes', some);
  act('selection.all');
  act('selection.deselect', () => some() || picked(sdk) !== null);
  for (const d of ['Up', 'Down', 'Left', 'Right'] as const) {
    act(`selection.nudge${d}`, some);
    act(`selection.nudge${d}Extended`, some);
  }
  act('selection.bringForward', some);
  act('selection.sendBackward', some);
}
