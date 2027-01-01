/** Which clips of a track are worth drawing. */
export interface Span {
  id: number;
  start: number;
  duration: number;
}
/** Below this many pixels a clip has no room for anything but its color. */
export const NARROW = 5;
export interface Seen {
  clips: Span[];
  narrow: Span[];
}
/** `all` is in order of start. `keep` are drawn wherever they are, such as the ones being dragged. `scale` is pixels a second. */
export function seen(
  all: readonly Span[],
  from: number,
  to: number,
  scale: number,
  keep: ReadonlySet<number>,
): Seen {
  const clips: Span[] = [];
  const narrow: Span[] = [];
  // Clips may overlap, and a long one can reach here from far to the left, so only the right side can be cut short.
  for (const s of all) {
    if (keep.has(s.id)) {
      clips.push(s);
      continue;
    }
    if (s.start > to) {
      if (!keep.size) {
        break;
      }
      continue;
    }
    if (s.start + s.duration < from) {
      continue;
    }
    (s.duration * scale < NARROW ? narrow : clips).push(s);
  }
  return { clips, narrow };
}
/** The clip under a time. */
export const under = (list: readonly Span[], time: number, near = 0): Span | undefined =>
  list.find((s) => time >= s.start - near && time < s.start + s.duration + near);
