/**
 * Automatic ducking. Some sound leads, such as dialogue, and the rest makes room for it. How far something goes
 * down follows how loud the lead is at that moment, so it dips under the words and comes up between them. It is
 * worked out from the sound itself on every change: nothing is keyframed, and moving a line moves the dip.
 */
import type { Evaluator } from '../document/evaluator';
import { soundOf } from './soundtracks';
import type { DesignBlockId } from '../document/types';

type Id = DesignBlockId;
export const RATE = 50;
/** On its own, a clip goes down until the lead is this far above it, in dB, and no further. */
export const CLEAR = 12;
const LEAST = 3;
const MOST = 24;
export type DuckMode = 'Auto' | 'Duck' | 'Lead' | 'Off';
export interface DuckTiming {
  /** Seconds for the whole way down. */
  attack: number;
  /** Stay down this long after a sound, so it doesn't flutter between syllables. */
  hold: number;
  /** Seconds for the whole way back. */
  release: number;
  /** Start this long before the sound. */
  lookahead: number;
}
export interface DuckCurve {
  /** Gain, 0 to 1, at a page time. */
  at(time: number): number;
  /** `RATE` a second from where the clip starts. */
  readonly values: Float32Array;
  /** As far as it goes down, in dB. */
  readonly depth: number;
  /** Page times where the curve bends. Straight lines between them are the curve. */
  readonly bends: number[];
}
const toDb = (v: number): number => (v > 1e-5 ? 20 * Math.log10(v) : -100);
const toGain = (db: number): number => 10 ** (db / 20);

/** How present a sound is at each moment, 0 to 1 against its own usual loudness, and that loudness in dB. Room tone and breaths count for nothing. */
export function presenceOf(level: Float32Array, floor = -50): { presence: Float32Array; usual: number } {
  let top = 0;
  for (const v of level) {
    if (v > top) {
      top = v;
    }
  }
  const least = Math.max(floor, toDb(top) - 30);
  const active = Array.from(level)
    .map(toDb)
    .filter((d) => d > least)
    .sort((a, b) => a - b);
  const usual = active.length ? active[Math.floor(active.length * 0.8)]! : -100;
  if (!active.length) {
    return { presence: new Float32Array(level.length), usual };
  }
  const full = usual - 1;
  const none = Math.max(floor, usual - 22);
  const span = Math.max(1, full - none);
  return {
    usual,
    presence: Float32Array.from(level, (v) => Math.min(1, Math.max(0, (toDb(v) - none) / span))),
  };
}
/** Fewer points for the same line, to within a quarter of a dB or so. */
function bendsOf(values: Float32Array, start: number): number[] {
  const out: number[] = [];
  const n = values.length;
  const put = (i: number): void => {
    out.push(start + i / RATE);
  };
  if (!n) {
    return out;
  }
  put(0);
  for (let a = 0; a < n - 1;) {
    // Go as far as one straight line holds, by keeping the slopes every point in between allows.
    let low = -Infinity;
    let high = Infinity;
    let b = a + 1;
    for (let i = a + 1; i < n && i - a <= RATE * 60; i++) {
      const slope = (values[i]! - values[a]!) / (i - a);
      if (slope < low || slope > high) {
        break;
      }
      b = i;
      const slack = (0.025 * Math.max(0.05, values[i]!)) / (i - a);
      low = Math.max(low, slope - slack);
      high = Math.min(high, slope + slack);
    }
    put(b);
    a = b;
  }
  return out;
}
/** Turns the reduction that is wanted at each moment, in dB, into one that moves like a hand on a fader. */
export function duckCurve(want: Float32Array, s: DuckTiming, start = 0): DuckCurve {
  const n = want.length;
  const values = new Float32Array(n);
  const ahead = Math.round(s.lookahead * RATE);
  const hold = Math.round(s.hold * RATE);
  let depth = 0;
  for (const v of want) {
    if (v > depth) {
      depth = v;
    }
  }
  if (depth > 0) {
    // The deepest wanted from a little before to a little after, so it is down in time and stays through syllables.
    const wide = new Float32Array(n);
    const queue: number[] = [];
    for (let i = 0, next = 0, head = 0; i < n; i++) {
      for (; next <= Math.min(n - 1, i + ahead); next++) {
        while (queue.length > head && want[queue[queue.length - 1]!]! <= want[next]!) {
          queue.pop();
        }
        queue.push(next);
      }
      while (queue[head]! < i - hold) {
        head++;
      }
      wide[i] = want[queue[head]!]!;
    }
    const down = depth / Math.max(1, s.attack * RATE);
    const up = depth / Math.max(1, s.release * RATE);
    const path = new Float32Array(n);
    let now = wide[0]!;
    for (let i = 0; i < n; i++) {
      const t = wide[i]!;
      path[i] = now = t > now ? Math.min(t, now + down) : Math.max(t, now - up);
    }
    for (let i = 0; i < n; i++) {
      values[i] = toGain(-(path[Math.max(0, i - 1)]! + 2 * path[i]! + path[Math.min(n - 1, i + 1)]!) / 4);
    }
  } else {
    values.fill(1);
  }
  return {
    values,
    depth,
    bends: bendsOf(values, start),
    at: (time) => {
      const p = (time - start) * RATE;
      const i = Math.floor(p);
      if (i < 0) {
        return values[0] ?? 1;
      }
      if (i >= n - 1) {
        return values[n - 1] ?? 1;
      }
      return values[i]! + (values[i + 1]! - values[i]!) * (p - i);
    },
  };
}

export const isMedia = (ev: Evaluator, id: Id): boolean => ev.media(id) !== null;
/** What a track is for: set by hand, or read from its name. */
export function roleOf(ev: Evaluator, track: Id): 'Dialogue' | 'Music' | 'Effects' | 'Ambience' | null {
  const set = ev.raw<string>(track, 'track/role');
  if (set !== 'Auto') {
    return set as 'Music';
  }
  const name = ev.block(track).name;
  return /dialog|dialogue|voice|\bvo\b|narrat|speech|interview|commentary/i.test(name)
    ? 'Dialogue'
    : /music|score|song|soundtrack/i.test(name)
      ? 'Music'
      : /\bsfx\b|\bfx\b|effect|foley/i.test(name)
        ? 'Effects'
        : /ambien|atmos|room tone/i.test(name)
          ? 'Ambience'
          : null;
}
/** Every track in a page, nested ones included, with whether something above it is muted. */
export function soundTracks(ev: Evaluator, page: Id): { id: Id; clips: Id[]; muted: boolean }[] {
  const out: { id: Id; clips: Id[]; muted: boolean }[] = [];
  const visit = (id: Id, muted: boolean, track: { id: Id; clips: Id[]; muted: boolean } | null): void => {
    const b = ev.block(id);
    if (!b) {
      return;
    }
    const off =
      muted ||
      !ev.raw<boolean>(id, 'visible') ||
      ((b.type === 'track' || b.type === 'page') && ev.raw<boolean>(id, 'playback/muted'));
    let here = track;
    if (b.type === 'track') {
      out.push((here = { id, clips: [], muted: off }));
    } else if (here && (b.type === 'audio' || b.type === 'graphic') && ev.media(id) !== null) {
      here.clips.push(id);
    }
    for (const c of b.children) {
      visit(c, off, here);
    }
  };
  visit(page, false, null);
  return out;
}
/** What a clip does: what was set on it, or what its track is for. Dialogue leads, and the rest makes room. */
export function duckModeOf(ev: Evaluator, clip: Id, track: Id): Exclude<DuckMode, 'Auto'> {
  const own = ev.raw<DuckMode>(ev.media(clip)!, 'duck/mode');
  if (own !== 'Auto') {
    return own;
  }
  return roleOf(ev, track) === 'Dialogue' ? 'Lead' : ev.raw<boolean>(track, 'duck/enabled') ? 'Duck' : 'Off';
}
/** The amount someone set, on the clip or its track. Without one, or at 0, it is as much as it takes. */
export function amountOf(ev: Evaluator, clip: Id, track: Id): number | null {
  for (const x of [ev.media(clip)!, track]) {
    const v = ev.raw<number>(x, 'duck/amount');
    if (v > 0) {
      return v;
    }
  }
  return null;
}
type Levels = (uri: string, duration: number) => Float32Array | null;
/** How loud a clip is on the timeline, `RATE` a second from its start, before any ducking. */
function levelOf(ev: Evaluator, id: Id, track: Id, levels: Levels): Float32Array | null {
  const media = ev.media(id)!;
  const audio = ev.block(media).type === 'audio';
  if (ev.raw<boolean>(media, 'playback/muted')) {
    return null;
  }
  const total = ev.raw<number>(media, audio ? 'audio/totalDuration' : 'fill/video/totalDuration');
  const peaks = levels(soundOf(ev, media), total);
  if (!peaks?.length) {
    return null;
  }
  const trim = ev.raw<number>(media, 'playback/trimOffset');
  const map = ev.remap(media);
  const gain =
    ev.raw<number>(track, 'playback/volume') *
    toGain(ev.raw<number>(media, 'sound/gain') + ev.raw<number>(track, 'sound/gain'));
  const loop = ev.raw<boolean>(media, 'playback/looping');
  const span = ev.raw<number>(media, 'playback/trimLength') || total;
  const back = ev.reversed(media);
  const moving = !!ev.block(media).keyframes['playback/volume']?.length;
  const volume = ev.raw<number>(media, 'playback/volume');
  return Float32Array.from({ length: Math.max(1, Math.ceil(ev.duration(id) * RATE)) }, (_, i) => {
    const local = i / RATE;
    let played = map.at(local);
    if (loop && span > 0) {
      played %= span;
    }
    // The highest of three neighbors, so the gap between two pitch periods isn't a pause.
    const at = Math.floor((back ? total - trim - played : trim + played) * RATE);
    return (
      Math.max(peaks[at] ?? 0, peaks[at - 1] ?? 0, peaks[at + 1] ?? 0) *
      gain *
      (moving ? ev.num(media, 'playback/volume', local) : volume)
    );
  });
}
/** Curves for every clip that makes room, by clip. `levels` gives a file's peaks at `RATE` a second, or null while they load. */
export function duckingOf(ev: Evaluator, page: Id, levels: Levels): Map<Id, DuckCurve> {
  const out = new Map<Id, DuckCurve>();
  if (!ev.raw<boolean>(page, 'duck/enabled')) {
    return out;
  }
  const all = soundTracks(ev, page)
    .filter((t) => !t.muted)
    .flatMap((t) =>
      t.clips.map((id) => ({
        id,
        track: t.id,
        mode: duckModeOf(ev, id, t.id),
        start: ev.start(id),
        end: ev.end(id),
      })),
    );
  const quiet = all.filter((c) => c.mode === 'Duck');
  const first = (t: number): number => Math.round(t * RATE);
  if (!quiet.length) {
    return out;
  }
  const leads = all
    .filter((c) => c.mode === 'Lead' && quiet.some((q) => q.start < c.end && q.end > c.start))
    .map((c) => ({ ...c, level: levelOf(ev, c.id, c.track, levels) }));
  const heard = new Map<string, ReturnType<typeof presenceOf>>();
  for (const q of quiet) {
    const over = leads.filter((l) => l.start < q.end && l.end > q.start);
    if (!over.length) {
      continue;
    }
    const n = (k: string): number => ev.raw<number>(q.track, `duck/${k}`);
    const floor = n('threshold');
    const set = amountOf(ev, q.id, q.track);
    const own = set === null ? levelOf(ev, q.id, q.track, levels) : null;
    const want = new Float32Array(Math.max(1, Math.ceil((q.end - q.start) * RATE)));
    // Both sides are asked for before either is known, so a caller learns every file it has to read.
    for (const l of over) {
      if (!l.level) {
        continue;
      }
      const level = l.level;
      const key = `${l.id} ${floor}`;
      const { presence, usual } = heard.get(key) ?? heard.set(key, presenceOf(level, floor)).get(key)!;
      const shift = first(q.start) - first(l.start);
      const from = Math.max(0, -shift);
      const to = Math.min(want.length, presence.length - shift);
      let depth = set;
      if (depth === null) {
        // Just enough: how loud this clip is while the lead sounds, against how loud the lead is.
        let power = 0;
        let count = 0;
        if (own) {
          for (let i = from; i < to; i++) {
            if (presence[i + shift]! > 0.2) {
              power += (own[i] ?? 0) ** 2;
              count++;
            }
          }
        }
        depth =
          count && power
            ? Math.round(
                Math.min(MOST, Math.max(LEAST, 10 * Math.log10(power / count) - (usual - CLEAR))) * 2,
              ) / 2
            : 0;
      }
      for (let i = from; i < to; i++) {
        const v = depth * presence[i + shift]!;
        if (v > want[i]!) {
          want[i] = v;
        }
      }
    }
    const curve = duckCurve(
      want,
      { attack: n('attack'), hold: n('hold'), release: n('release'), lookahead: n('lookahead') },
      q.start,
    );
    if (curve.depth > 0) {
      out.set(q.id, curve);
    }
  }
  return out;
}
