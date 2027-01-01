/** Three-point editing: any three of source in, source out, timeline in and timeline out decide the fourth. */
export interface Points {
  sourceIn?: number | null;
  sourceOut?: number | null;
  /** Length of the source, when known. */
  sourceLength?: number | null;
  recordIn?: number | null;
  recordOut?: number | null;
  /** The playhead: used when the timeline has no marks. */
  now: number;
}
export interface Fitted {
  from: number;
  duration: number;
  at: number;
  /** Seconds of the marked part that the source couldn't fill. */
  short: number;
}
export function threePoint(p: Points): Fitted {
  const length = p.sourceLength ?? Infinity;
  const sIn = p.sourceIn ?? null;
  const sOut = p.sourceOut ?? null;
  const rIn = p.recordIn ?? null;
  const rOut = p.recordOut ?? null;
  let from: number;
  let duration: number;
  let at: number;
  let wanted: number;
  if (rIn !== null && rOut !== null) {
    // Both ends of the timeline are set, so they decide the length. With only an out on the source, it is laid in from its end.
    wanted = duration = rOut - rIn;
    at = rIn;
    from = sIn ?? (sOut !== null ? sOut - duration : 0);
  } else {
    from = sIn ?? 0;
    wanted = duration = (sOut ?? length) - from;
    at = rIn ?? (rOut !== null ? rOut - duration : p.now);
  }
  // What lies before the start of the source or of the timeline doesn't exist.
  if (from < 0) {
    at -= from;
    duration += from;
    from = 0;
  }
  if (at < 0) {
    from -= at;
    duration += at;
    at = 0;
  }
  duration = Math.min(duration, length - from);
  return { from, duration, at, short: Number.isFinite(wanted) ? Math.max(0, wanted - duration) : 0 };
}
