/** Where to cut a long recording so that no word is cut, and which parts nobody speaks in. Whisper hears at most 30 seconds at once, and makes things up when it hears silence. */
export const RATE = 16000;
const STEP = RATE / 50;
export interface Window {
  from: number;
  to: number;
}
/** Loudness fifty times a second. */
export function levels(x: Float32Array): Float32Array {
  const out = new Float32Array(Math.ceil(x.length / STEP));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    const a = i * STEP;
    const z = Math.min(x.length, a + STEP);
    for (let k = a; k < z; k++) {
      sum += x[k]! * x[k]!;
    }
    out[i] = Math.sqrt(sum / Math.max(1, z - a));
  }
  return out;
}
/** Quieter than this is silence: a little above the room, and never above what could be speech. */
export function floorOf(l: Float32Array): number {
  const s = Float32Array.from(l).sort();
  const at = (p: number): number => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  return Math.min(0.006, Math.max(0.0008, at(0.1) * 2.2, at(0.95) * 0.04));
}
/** Stretches of at most `most` seconds, in samples, cut in the quietest place. With `more` to come, the last one is left open. */
export function windows(
  x: Float32Array,
  { most = 28, pause = 2, more = false }: { most?: number; pause?: number; more?: boolean } = {},
): { list: Window[]; /** Where to go on from when there is more. */ rest: number } {
  const l = levels(x);
  const quiet = floorOf(l);
  const n = l.length;
  const list: Window[] = [];
  const limit = most * 50;
  const long = pause * 50;
  const lead = 20;
  const tail = 20;
  let i = 0;
  while (i < n) {
    while (i < n && l[i]! <= quiet) {
      i++;
    }
    if (i >= n) {
      break;
    }
    const from = Math.max(list.length ? list[list.length - 1]!.to / STEP : 0, i - lead);
    let end = -1;
    let still = 0;
    let k = i;
    for (; k < n && k - from < limit; k++) {
      still = l[k]! <= quiet ? still + 1 : 0;
      if (still >= long) {
        end = k - still + 1 + tail;
        break;
      }
    }
    if (end < 0 && k >= n) {
      if (more) {
        return { list, rest: Math.floor(from) * STEP };
      }
      end = n - still + (still ? tail : 0);
    }
    if (end < 0) {
      let best = Infinity;
      for (let j = Math.floor(from + limit * 0.5); j < from + limit - 5; j++) {
        let sum = 0;
        for (let q = 0; q < 10; q++) {
          sum += l[Math.min(n - 1, j + q)]!;
        }
        if (sum <= best) {
          best = sum;
          end = j + 5;
        }
      }
    }
    end = Math.min(n, Math.max(end, Math.ceil(from) + 5));
    list.push({ from: Math.floor(from) * STEP, to: Math.min(x.length, end * STEP) });
    i = end;
  }
  return { list, rest: x.length };
}
type Word = { text: string; start: number; end: number };
/** Puts pieces of words together, drops what isn't speech and the loops Whisper gets stuck in, and gives every word a believable length. */
export function clean(words: readonly Word[], length: number): Word[] {
  const out: Word[] = [];
  let inside = false;
  for (const w of words) {
    const text = w.text.replace(/[♪♫]+/g, '').trim();
    if (/^[[(]/.test(text)) {
      inside = true;
    }
    const skip = inside;
    if (/[\])][.,]?$/.test(text)) {
      inside = false;
    }
    if (skip || !text) {
      continue;
    }
    const last = out[out.length - 1];
    const start = Math.min(length, Math.max(0, w.start));
    const end = Math.min(length, Math.max(start, w.end));
    if (
      last &&
      (/^[-–'’.,!?;:%…]/.test(text) || (/[-–]$/.test(last.text) && last.text.length > 1)) &&
      start - last.end < 0.3
    ) {
      last.text += text;
      last.end = Math.max(last.end, end);
      continue;
    }
    if (/^[-–.,!?;:…]+$/.test(text)) {
      continue;
    }
    out.push({ text, start, end });
  }
  // The same few words over and over.
  const same = (a: number, b: number, n: number): boolean => {
    for (let k = 0; k < n; k++) {
      if (
        out[a + k]?.text.toLowerCase().replace(/\W+$/, '') !==
        out[b + k]?.text.toLowerCase().replace(/\W+$/, '')
      ) {
        return false;
      }
    }
    return true;
  };
  for (let n = 1; n <= 8; n++) {
    for (let i = 0; i + n < out.length; i++) {
      let r = 1;
      while (i + (r + 1) * n <= out.length && same(i, i + r * n, n)) {
        r++;
      }
      if (r >= (n === 1 ? 6 : 4)) {
        out.splice(i + n, (r - 1) * n);
      }
    }
  }
  for (const [i, w] of out.entries()) {
    const next = out[i + 1];
    if (next) {
      next.start = Math.max(next.start, w.start);
      w.end = Math.min(Math.max(w.end, w.start + 0.04), Math.max(next.start, w.start + 0.04));
    }
    w.end = Math.min(length, Math.max(w.start + 0.04, Math.min(w.end, w.start + 0.5 + w.text.length * 0.14)));
  }
  return out;
}
