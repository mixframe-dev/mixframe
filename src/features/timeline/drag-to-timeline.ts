/** Dragging footage to the timeline: from the source viewer with the pointer, or from the library. The timeline draws it at its real length. */
import type { CompleteAssetResult } from '../../scene/api/asset';
import type { Take } from './marks';
import { report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

export interface Carried {
  uri?: string;
  kind: string;
  name: string;
  /** Where in the file it starts, and for how long. */
  from: number;
  duration: number;
  /** Length of the whole file. */
  length?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  take: Take;
  /** Whether the file has sound. */
  sound: boolean;
  /** Several things, one after another. */
  many?: CompleteAssetResult[];
  /** Never put it over something else: use a free spot, or a new track. */
  safe?: boolean;
}
export interface Spot {
  clientX: number;
  clientY: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}
/** What the timeline offers to whoever is dragging. `hover` says whether it would land there. */
export interface Landing {
  hover(item: Carried, at: Spot): boolean;
  leave(): void;
  drop(item: Carried): Promise<void>;
}
export const landings = new WeakMap<Mixframe, Landing>();
/** The label that follows the pointer until it reaches the timeline. */
export interface Tag {
  x: number;
  y: number;
  name: string;
  duration: number;
  take: Take;
  text: string;
}

export function carry(sdk: Mixframe, e: PointerEvent, item: () => Carried | null): void {
  if (e.button !== 0) {
    return;
  }
  const el = e.currentTarget as HTMLElement;
  const root = sdk.root!.shadowRoot!;
  const land = landings.get(sdk);
  const tag = (v: Tag | null): void => sdk.ui.setGlobalStateValue('nle.carry', v);
  let what: Carried | null = null;
  let over: 'timeline' | 'picture' | null = null;
  let mode: 'insert' | 'overwrite' = 'overwrite';
  let last: Spot = e;
  let dropped = false;
  const move = (n: PointerEvent | KeyboardEvent): void => {
    const p: Spot =
      n instanceof PointerEvent
        ? n
        : {
            clientX: last.clientX,
            clientY: last.clientY,
            altKey: n.altKey,
            ctrlKey: n.ctrlKey,
            metaKey: n.metaKey,
          };
    last = p;
    if (!what) {
      if (Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) < 5) {
        return;
      }
      what = item();
      if (!what) {
        return;
      }
      document.documentElement.style.cursor = 'grabbing';
    }
    mode = p.ctrlKey || p.metaKey ? 'insert' : 'overwrite';
    over = land?.hover(what, p)
      ? 'timeline'
      : root
            .elementsFromPoint(p.clientX, p.clientY)
            .some((x) => x.closest('.pane.into .stage, .pane.into .canvas'))
        ? 'picture'
        : null;
    if (over !== 'timeline') {
      land?.leave();
    }
    const box = root.querySelector('.editor')!.getBoundingClientRect();
    tag(
      over === 'timeline'
        ? null
        : {
            x: p.clientX - box.left,
            y: p.clientY - box.top,
            name: what.name,
            duration: what.duration,
            take: what.take,
            text:
              over === 'picture'
                ? mode === 'insert'
                  ? 'Insert at the playhead'
                  : 'Overwrite at the playhead'
                : 'Drop it on the timeline',
          },
    );
  };
  const key = (k: KeyboardEvent): void => {
    if (k.key === 'Escape') {
      k.preventDefault();
      k.stopPropagation();
      over = null;
      dropped = true;
      el.releasePointerCapture(e.pointerId);
    } else if (what && /^(Control|Meta|Alt)/.test(k.key)) {
      move(k);
    }
  };
  const up = (): void => {
    dropped = true;
  };
  const still = (c: Event): void => {
    c.stopPropagation();
    c.preventDefault();
  };
  const end = async (): Promise<void> => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    removeEventListener('keydown', key, true);
    removeEventListener('keyup', key, true);
    document.documentElement.style.cursor = '';
    tag(null);
    if (!what) {
      return;
    }
    // The click that ends a drag isn't a click.
    el.addEventListener('click', still, true);
    setTimeout(() => el.removeEventListener('click', still, true), 0);
    const to = dropped ? over : null;
    if (to !== 'timeline') {
      land?.leave();
    }
    try {
      if (to === 'timeline') {
        await land!.drop(what);
      } else if (to === 'picture') {
        await sdk.actions.run(`source.${mode}`, what.take);
      }
      if (to) {
        sdk.ui.setGlobalStateValue('nle.viewer', 'record');
      }
    } catch (x) {
      land?.leave();
      report(sdk, x);
    }
  };
  el.setPointerCapture(e.pointerId);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  addEventListener('keydown', key, true);
  addEventListener('keyup', key, true);
  el.addEventListener('lostpointercapture', () => void end(), { once: true });
}
