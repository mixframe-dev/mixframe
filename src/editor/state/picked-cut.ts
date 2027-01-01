import type { Mixframe } from '../sdk';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export type Side3 = 'join' | 'head' | 'tail';

export interface PickedCut {
  clip: Id;
  side: Side3;
}

/** The transition someone clicked on the timeline, while it exists. */
export function picked(sdk: Mixframe): PickedCut | null {
  const c = sdk.ui.getGlobalStateValue<PickedCut | null>('nle.cut', null);
  const { block: B } = sdk.engine;
  if (!c || !B.isValid(c.clip) || B.findAllSelected().length) {
    return null;
  }
  return (c.side === 'join' ? B.getTransition(c.clip) !== null : sdk.edits.edges(c.clip)[c.side] > 0)
    ? c
    : null;
}

export function dropPicked(sdk: Mixframe): void {
  const c = picked(sdk);
  if (!c) {
    return;
  }
  if (c.side === 'join') {
    sdk.edits.transition(c.clip, null);
  } else {
    sdk.edits.edge(c.clip, c.side, null);
  }
  sdk.ui.setGlobalStateValue('nle.cut', null);
}
