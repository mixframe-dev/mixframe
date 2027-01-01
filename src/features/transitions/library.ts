import { addShelf, asset, type CardArt, selectedFor } from '../../editor/library';
import type { AssetResult } from '../../scene/api/asset';
import { isExtra, LIBRARY } from '../../scene/effects/library';
import type { Mixframe } from '../../editor/sdk';

const TRANSITIONS = (
  [
    ['cross-fade', 'Dissolve'],
    ['film-dissolve', 'Film dissolve'],
    ['additive-dissolve', 'Additive dissolve'],
    ['fade-to-black', 'Dip to black'],
    ['fade-to-white', 'Dip to white'],
    ['wipe', 'Wipe'],
    ['gradient-wipe', 'Soft wipe'],
    ['push', 'Push'],
    ['slide', 'Slide'],
    ['cross-zoom', 'Zoom'],
    ...LIBRARY.transitions.filter((t) => isExtra(`transition/${t.id}`)).map((t) => [t.id, t.label] as const),
  ] as const
).map(([id, label]) =>
  asset(
    id,
    label,
    isExtra(`transition/${id}`) ? 'Extra' : 'Core',
    'transition',
    { transition: id },
    isExtra(`transition/${id}`) ? { extra: true } : {},
  ),
);

export const transitionCard = (a: AssetResult): CardArt => ({
  class: `cut cut-${(a.payload as { transition?: string } | undefined)?.transition}`,
});

/** Fills its part of the library. */
export function stockTransitions(sdk: Mixframe): void {
  const { block: B } = sdk.engine;
  addShelf(sdk, 'ly.img.transition', TRANSITIONS, async (a) => {
    const type = (a.payload as unknown as { transition: string }).transition;
    const E = sdk.edits;
    // Shared where clips touch; a clip that stands alone gets one at both ends, like Premiere's default transition.
    const all = B.findAllSelected();
    const ids = all.length ? all : selectedFor(sdk, 'a transition');
    const { side } = a.payload as unknown as { side?: 'head' | 'tail' };
    for (const id of ids) {
      if (side) {
        E.place(id, side, type);
        continue;
      }
      const next = E.next(id);
      const prev = E.previous(id);
      if (next !== null) {
        E.place(id, 'tail', type);
      } else if (prev !== null) {
        E.place(id, 'head', type);
      } else {
        E.edge(id, 'head', type);
        E.edge(id, 'tail', type);
      }
    }
    return undefined;
  });
}
