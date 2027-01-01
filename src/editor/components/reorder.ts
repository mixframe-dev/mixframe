import { reactive } from 'vue';

/** The row being dragged, and where it would land. One pointer, so one at a time. */
const held = reactive({ list: '', from: -1, over: -1, below: false });
const release = (): void => {
  Object.assign(held, { list: '', from: -1, over: -1 });
};
/** How far a mouse goes, and how long a finger rests, before it is a drag and not a click or a scroll. */
const FAR = 4;
const REST = 300;

interface Place {
  el: HTMLElement;
  index: number;
}
const placesOf = (el: HTMLElement, list: string): Place[] =>
  [...(el.getRootNode() as ShadowRoot | Document).querySelectorAll<HTMLElement>('[data-sort]')]
    .filter((x) => x.dataset['sort'] === list)
    .map((x) => ({ el: x, index: Number(x.dataset['sortAt']) }));

/** Where a row let go of here would land. What is open under a row counts as part of it. */
function landing(places: Place[], at: number, across: boolean): { over: number; below: boolean } {
  const start = ({ el }: Place): number => el.getBoundingClientRect()[across ? 'left' : 'top'];
  const last = places.at(-1)!;
  const end = (last.el.matches('header') ? last.el.parentElement! : last.el).getBoundingClientRect()[
    across ? 'right' : 'bottom'
  ];
  const next = places.find((p, i) => {
    const until = i + 1 < places.length ? start(places[i + 1]!) : across ? end : Math.max(end, start(p) + 1);
    return at < (start(p) + until) / 2;
  });
  return next ? { over: next.index, below: false } : { over: last.index, below: true };
}

export interface Sortable {
  /** Rows can only change places within the same list. */
  list: string;
  index: number;
  /** The rows are side by side. */
  across?: boolean;
  /** `to` is the place in the list once the row is taken out of where it was. */
  move(from: number, to: number): void;
}

/** What a row needs to be dragged to another place in its list, or moved there with Alt and the arrow keys. */
export function sortable({ list, index, across, move }: Sortable): Record<string, unknown> {
  const here = held.list === list && held.over === index && held.from !== index;
  return {
    'data-sort': list,
    'data-sort-at': index,
    class: {
      sortable: true,
      held: held.list === list && held.from === index,
      'land-above': here && !held.below,
      'land-below': here && held.below,
    },
    onPointerdown: (e: PointerEvent) => {
      if (e.button || (e.target as HTMLElement).closest('input, select, textarea')) {
        return;
      }
      follow(e, { list, index, across, move });
    },
    onKeydown: (e: KeyboardEvent) => {
      const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!by || !e.altKey) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      // The next row that is shown: the list may hold some that are not.
      const places = placesOf(e.currentTarget as HTMLElement, list);
      const to = places[places.findIndex((p) => p.index === index) + by];
      if (to) {
        move(index, to.index);
      }
    },
  };
}

function follow(e: PointerEvent, { list, index, across = false, move }: Sortable): void {
  const el = e.currentTarget as HTMLElement;
  const touch = e.pointerType === 'touch';
  let dragging = false;
  const lift = (): void => {
    dragging = true;
    Object.assign(held, { list, from: index });
  };
  const rest = touch ? setTimeout(lift, REST) : undefined;
  const on = (n: PointerEvent): void => {
    if (n.pointerId !== e.pointerId) {
      return;
    }
    if (!dragging) {
      if (Math.hypot(n.clientX - e.clientX, n.clientY - e.clientY) < FAR) {
        return;
      }
      if (touch) {
        stop();
        return;
      }
      lift();
    }
    const places = placesOf(el, list);
    if (places.length) {
      Object.assign(held, landing(places, across ? n.clientX : n.clientY, across));
    }
  };
  const up = (n: PointerEvent): void => {
    if (n.pointerId !== e.pointerId) {
      return;
    }
    const { from, over, below } = held;
    const done = dragging;
    stop();
    if (!done) {
      return;
    }
    // The click that ends a drag opens nothing.
    const quiet = (c: Event): void => c.stopPropagation();
    addEventListener('click', quiet, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', quiet, true));
    if (over < 0) {
      return;
    }
    const at = over + (below ? 1 : 0);
    const to = at > from ? at - 1 : at;
    if (to !== from) {
      move(from, to);
    }
  };
  const still = (t: Event): void => {
    if (dragging) {
      t.preventDefault();
    }
  };
  const escape = (k: KeyboardEvent): void => {
    if (k.key === 'Escape' && dragging) {
      k.stopPropagation();
      stop();
    }
  };
  function stop(): void {
    clearTimeout(rest);
    release();
    removeEventListener('pointermove', on);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', stop);
    removeEventListener('touchmove', still);
    removeEventListener('selectstart', still, true);
    removeEventListener('keydown', escape, true);
  }
  addEventListener('pointermove', on);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', stop);
  addEventListener('touchmove', still, { passive: false });
  addEventListener('selectstart', still, true);
  addEventListener('keydown', escape, true);
}
