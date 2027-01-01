import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';
import { many } from '../playback/shuttle';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function timelineShortcuts(sdk: Mixframe): void {
  const { engine, edits: E, ui } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  // --- what a hand on the keyboard expects ---
  const frame = (): number => 1 / B.getFloat(engine.scene.get()!, 'scene/frameRate');
  const lead = (): Id[] => {
    const done = new Set<Id>();
    const out: Id[] = [];
    for (const c of chosen()) {
      if (!done.has(c)) {
        out.push(c);
        E.cuts.linked(c).forEach((x) => done.add(x));
      }
    }
    return out;
  };
  const { on, has, act, some, cmd, chosen, step, ranged } = shortcutKit(sdk);

  cmd('timeline.previous-cut');
  cmd('timeline.next-cut');
  cmd('timeline.lift', ranged);
  cmd('timeline.extract', ranged);
  act('selection.split', () => has('split'));
  cmd('timeline.cut-all', () => has('split'));
  cmd('timeline.trim-head');
  cmd('timeline.trim-tail');
  on(
    'timeline.extend',
    step(() => {
      E.cuts.trimBy(chosen(), E.now(), 'playhead');
    }),
  );
  for (const [name, n] of [
    ['back', () => -1],
    ['forward', () => 1],
    ['back-many', () => -many(sdk)],
    ['forward-many', () => many(sdk)],
  ] as const) {
    on(
      `trim.${name}`,
      step(() => {
        E.cuts.trimBy(chosen(), E.now(), n() * frame());
      }),
    );
  }
  for (const [name, n] of [
    ['left', () => -1],
    ['right', () => 1],
    ['left-many', () => -many(sdk)],
    ['right-many', () => many(sdk)],
  ] as const) {
    on(
      `slip.${name}`,
      step(() => {
        for (const c of lead()) {
          const m = E.mediaOf(c);
          if (m !== null) {
            E.cuts.slip(c).move(-n() * frame() * (ev.remap(m).constant ?? 1));
          }
        }
      }),
      some,
    );
    on(
      `slide.${name}`,
      step(() => {
        for (const c of lead()) {
          E.cuts.slide(c).move(n() * frame());
        }
      }),
      some,
    );
  }
  on(
    'clip.toggle',
    step(() => {
      const ids = [...new Set(chosen().flatMap((c) => E.cuts.linked(c)))];
      const show = ids.some((c) => !B.isVisible(c));
      for (const c of ids) {
        B.setVisible(c, show);
      }
    }),
    some,
  );
  on(
    'clip.speed-window',
    () => ui.setGlobalStateValue('nle.quick', 'speed'),
    () => chosen().some((c) => E.mediaOf(c) !== null),
  );
  on(
    'tool.track',
    () => ui.setGlobalStateValue('nle.tool', 'track'),
    () => has('trimTools'),
  );
  for (const [id, base] of [
    ['tool.forward-one', 'forward'],
    ['tool.backward-one', 'backward'],
  ] as const) {
    on(
      id,
      () => {
        ui.setGlobalStateValue('nle.tool', base);
        ui.setGlobalStateValue('nle.tool.one', true);
      },
      () => has('trimTools'),
    );
  }
  cmd('clip.ripple-delete', some);
  on(
    'clip.freeze-here',
    () => {
      const id = B.findAllSelected().find((x) => E.mediaOf(x) !== null && !B.getType(x).endsWith('/audio'));
      return id === undefined ? undefined : sdk.commands.run('clip.freeze', { clip: id });
    },
    () => some() && has('freezeFrame'),
  );
  act('timeline.zoom.in');
  act('timeline.zoom.out');
  act('timeline.zoom.fit');
  on('snap.toggle', () => {
    const v = !engine.editor.getSetting('timeline/snap');
    engine.editor.setSetting('timeline/snap', v);
    engine.editor.setSetting('canvas/snap', v);
  });
  on(
    'keyframes.toggle',
    () =>
      ui.setGlobalStateValue(
        'nle.timeline.lanes',
        !ui.getGlobalStateValue('nle.timeline.lanes', ui.level === 2),
      ),
    () => has('keyframes'),
  );
}
