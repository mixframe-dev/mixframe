import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function mixerShortcuts(sdk: Mixframe): void {
  const { engine, edits: E, ui } = sdk;
  const B = engine.block;
  const louder = (by: number): (() => void) =>
    step(() => {
      const seen = new Set<Id>();
      for (const c of chosen().flatMap((x) => E.cuts.linked(x))) {
        const m = E.mediaOf(c);
        if (m === null || seen.has(m) || (!B.getType(c).endsWith('/audio') && B.isMuted(m))) {
          continue;
        }
        seen.add(m);
        B.setFloat(m, 'sound/gain', Math.max(-60, Math.min(24, B.getFloat(m, 'sound/gain') + by)));
      }
    });
  const { on, has, some, step, chosen } = shortcutKit(sdk);

  on(
    'audio.gain-window',
    () => ui.setGlobalStateValue('nle.quick', 'gain'),
    () => chosen().some((c) => E.mediaOf(c) !== null),
  );
  on('audio.louder', louder(1), some);
  on('audio.softer', louder(-1), some);
  on(
    'mixer.toggle',
    () => sdk.actions.run('mixer.toggle'),
    () => has('mixer'),
  );
  for (const r of ['viewers', 'timeline', 'mixer'] as const) {
    on(
      `rows.${r}`,
      () => sdk.actions.run(`rows.${r}`),
      () => has('mixer') && !ui.model.phone && ui.getGlobalStateValue('nle.mixer', false),
    );
  }
}
