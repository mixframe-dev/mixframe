/**
 * Text whose parts look different from each other: which characters carry which style, when each word is
 * spoken, and which lines are a list. Positions are UTF-16 offsets into the stored text.
 */
import type { Color, Typeface } from '../document/types';

export type TextCase = 'Normal' | 'Uppercase' | 'Lowercase' | 'Titlecase';
/** What a stretch of characters can have of its own. `size` is relative to the block's font size. */
export interface Span {
  color?: Color;
  weight?: string;
  style?: string;
  size?: number;
  typeface?: Typeface;
  underline?: boolean;
  strikethrough?: boolean;
  overline?: boolean;
  case?: TextCase;
  spacing?: number;
  script?: 'Normal' | 'Superscript' | 'Subscript';
  /** Up from the line, in pixels. */
  shift?: number;
  /** Letters this much wider than drawn. */
  stretch?: number;
  features?: { tag: string; value: number }[];
  axes?: { tag: string; value: number }[];
  request?: { family: string };
}
export interface TextRun extends Span {
  from: number;
  to: number;
}
/** When a word is spoken, in seconds from the start of the block. */
export interface TextTiming {
  from: number;
  to: number;
  start: number;
  end: number;
}
export type ListStyle = 'None' | 'Unordered' | 'Ordered';
export interface ListLine {
  style: ListStyle;
  level: number;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const bare = ({ from: _, to: __, ...s }: TextRun): Span => s;
/** Sorted, without gaps in meaning: nothing empty, nothing plain, equal neighbours joined. */
function tidy(runs: TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const r of runs) {
    if (r.to <= r.from || !Object.keys(bare(r)).length) {
      continue;
    }
    const last = out[out.length - 1];
    if (last && last.to === r.from && same(sorted(bare(last)), sorted(bare(r)))) {
      last.to = r.to;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}
const sorted = (s: Span): [string, unknown][] => Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1));
/** Give a stretch some values. A value of `undefined` goes back to the block's own. */
export function restyle(runs: readonly TextRun[], from: number, to: number, change: Span): TextRun[] {
  if (to <= from) {
    return [...runs];
  }
  const cuts = [...new Set([from, to, ...runs.flatMap((r) => [r.from, r.to])])].sort((a, b) => a - b);
  const out: TextRun[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i]!;
    const b = cuts[i + 1]!;
    const now = runs.find((r) => r.from <= a && r.to >= b);
    const next: TextRun = {
      ...(now ? bare(now) : {}),
      ...(a >= from && b <= to ? change : {}),
      from: a,
      to: b,
    };
    for (const k of Object.keys(next) as (keyof TextRun)[]) {
      if (next[k] === undefined) {
        delete next[k];
      }
    }
    out.push(next);
  }
  return tidy(out);
}
/** After an edit, styles stay with their characters. New characters look like the one before them. */
export function moved(runs: readonly TextRun[], from: number, to: number, added: number): TextRun[] {
  const by = added - (to - from);
  const out: TextRun[] = [];
  const donor = to > from ? from : from - 1;
  const own = added > 0 ? runs.find((r) => r.from <= donor && r.to > donor) : undefined;
  for (const r of runs) {
    if (r.from < from) {
      out.push({ ...r, to: Math.min(r.to, from) });
    }
    if (r.to > to) {
      out.push({ ...r, from: Math.max(r.from, to) + by, to: r.to + by });
    }
  }
  if (own) {
    out.push({ ...own, from, to: from + added });
  }
  return tidy(out.sort((a, b) => a.from - b.from));
}
export const runAt = (runs: readonly TextRun[], i: number): TextRun | undefined =>
  runs.find((r) => r.from <= i && r.to > i);
/** Every value found in a stretch, in order, each once. */
export function valuesIn<K extends keyof Span>(
  runs: readonly TextRun[],
  from: number,
  to: number,
  key: K,
  base: NonNullable<Span[K]>,
): NonNullable<Span[K]>[] {
  const out: NonNullable<Span[K]>[] = [];
  const add = (v: NonNullable<Span[K]>): void => {
    if (!out.some((x) => same(x, v))) {
      out.push(v);
    }
  };
  for (let i = from; i < Math.max(from + 1, to);) {
    const r = runAt(runs, i);
    add((r?.[key] ?? base) as NonNullable<Span[K]>);
    const next = r ? r.to : Math.min(...runs.filter((x) => x.from > i).map((x) => x.from), to);
    i = Math.max(i + 1, next);
  }
  return out;
}

export const wordsOf = (text: string): { from: number; to: number }[] =>
  [...text.matchAll(/\S+/g)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
/** Share a stretch of time between words, longer words getting more of it. */
export function spread(words: { from: number; to: number }[], start: number, end: number): TextTiming[] {
  const weigh = (w: { from: number; to: number }): number => w.to - w.from + 1.5;
  const all = words.reduce((s, w) => s + weigh(w), 0);
  let at = start;
  return words.map((w) => {
    const length = ((end - start) * weigh(w)) / all;
    const t = { from: w.from, to: w.to, start: at, end: at + length };
    at += length;
    return t;
  });
}
/** Keep word times through a text edit: untouched words keep theirs, changed ones share the time of what they replaced. */
export function retime(timings: readonly TextTiming[], before: string, after: string): TextTiming[] {
  if (!timings.length) {
    return [];
  }
  const a = wordsOf(before);
  const b = wordsOf(after);
  if (!b.length) {
    return [];
  }
  const of = (w: { from: number; to: number }): TextTiming | undefined =>
    timings.find((t) => t.from < w.to && t.to > w.from);
  const old = a.map(of);
  const word = (text: string, w: { from: number; to: number }): string => text.slice(w.from, w.to);
  if (a.length === b.length) {
    return b.flatMap((w, i) =>
      old[i] ? [{ from: w.from, to: w.to, start: old[i]!.start, end: old[i]!.end }] : [],
    );
  }
  let head = 0;
  let tail = 0;
  while (head < Math.min(a.length, b.length) && word(before, a[head]!) === word(after, b[head]!)) {
    head++;
  }
  while (
    tail < Math.min(a.length, b.length) - head &&
    word(before, a[a.length - 1 - tail]!) === word(after, b[b.length - 1 - tail]!)
  ) {
    tail++;
  }
  const keep = (i: number, j: number): TextTiming[] =>
    old[i] ? [{ from: b[j]!.from, to: b[j]!.to, start: old[i]!.start, end: old[i]!.end }] : [];
  const start = old.slice(0, head).reverse().find(Boolean)?.end ?? timings[0]!.start;
  const end = old.slice(a.length - tail).find(Boolean)?.start ?? timings[timings.length - 1]!.end;
  let fresh = b.slice(head, b.length - tail);
  let first = b.slice(0, head).flatMap((_, i) => keep(i, i));
  let from = start;
  // Words added where no time is left take some from the word before.
  if (fresh.length && end - start < 0.04 * fresh.length && first.length) {
    from = first[first.length - 1]!.start;
    fresh = [b[head - 1]!, ...fresh];
    first = first.slice(0, -1);
  }
  return [
    ...first,
    ...spread(fresh, from, Math.max(end, from)),
    ...b.slice(b.length - tail).flatMap((_, i) => keep(a.length - tail + i, b.length - tail + i)),
  ];
}

/** One character as it is drawn, and where it comes from in the stored text. */
export interface Glyph {
  text: string;
  at: number;
}
const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
export const graphemes = (s: string): string[] =>
  segmenter ? [...segmenter.segment(s)].map((x) => x.segment) : [...s];
export const variablePattern = /\{\{\s*([^{}]+?)\s*\}\}/g;
export function glyphsOf(
  text: string,
  variables: Readonly<Record<string, string>>,
  runs: readonly TextRun[],
  base: TextCase,
): Glyph[] {
  const plain: Glyph[] = [];
  let last = 0;
  const add = (s: string, from: number): void => {
    let at = from;
    for (const g of graphemes(s)) {
      plain.push({ text: g, at });
      at += g.length;
    }
  };
  for (const m of text.matchAll(variablePattern)) {
    const v = variables[m[1]!];
    if (v === undefined) {
      continue;
    }
    add(text.slice(last, m.index), last);
    for (const g of graphemes(v)) {
      plain.push({ text: g, at: m.index });
    }
    last = m.index + m[0].length;
  }
  add(text.slice(last), last);
  let start = true;
  return plain.map((g) => {
    const c = runAt(runs, g.at)?.case ?? base;
    const first = start;
    const blank = !g.text.trim();
    start = blank || /[-–—("“‘]/.test(g.text);
    return c === 'Normal' || blank
      ? g
      : {
          ...g,
          text:
            c === 'Uppercase'
              ? g.text.toUpperCase()
              : c === 'Lowercase'
                ? g.text.toLowerCase()
                : first
                  ? g.text.toUpperCase()
                  : g.text.toLowerCase(),
        };
  });
}
export const cased = (text: string, c: TextCase): string =>
  glyphsOf(text, {}, [], c)
    .map((g) => g.text)
    .join('');
export const paragraphAt = (text: string, i: number): number =>
  text.slice(0, Math.max(0, i)).split('\n').length - 1;
/** What stands in front of each paragraph. Numbers count within their level and start over after a gap. */
export function markersOf(count: number, lists: readonly (ListLine | null)[]): (string | null)[] {
  const n: number[] = [];
  return Array.from({ length: count }, (_, i) => {
    const l = lists[i];
    if (!l || l.style === 'None') {
      n.length = 0;
      return null;
    }
    n.length = Math.min(n.length, l.level + 1);
    if (l.style === 'Unordered') {
      n[l.level] = 0;
      return ['•', '◦', '▪'][l.level % 3]!;
    }
    n[l.level] = (n[l.level] ?? 0) + 1;
    return `${n[l.level]}.`;
  });
}

// --- captions in files ---
export interface Cue {
  start: number;
  end: number;
  text: string;
  words?: { text: string; start: number; end: number }[];
}
const seconds = (s: string): number =>
  s
    .trim()
    .replace(',', '.')
    .split(':')
    .reduce((t, p) => t * 60 + Number(p), 0);
/** SubRip or WebVTT. WebVTT's inline times become word times. */
export function parseCues(source: string): Cue[] {
  const time = String.raw`(?:\d+:)?\d+:\d+[.,]\d+`;
  const out: Cue[] = [];
  for (const m of source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .matchAll(
      new RegExp(String.raw`(${time})[ \t]*-->[ \t]*(${time})[^\n]*\n([\s\S]*?)(?=\n[ \t]*\n|\s*$)`, 'g'),
    )) {
    const start = seconds(m[1]!);
    const end = seconds(m[2]!);
    const raw = m[3]!;
    const clean = (s: string): string =>
      s
        .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&');
    const text = clean(raw).trim();
    if (!text || !(end > start)) {
      continue;
    }
    const parts = raw.split(new RegExp(`<(${time})>`));
    const words: NonNullable<Cue['words']> = [];
    if (parts.length > 1) {
      for (let i = 0; i < parts.length; i += 2) {
        const from = i ? seconds(parts[i - 1]!) : start;
        const to = i + 1 < parts.length ? seconds(parts[i + 1]!) : end;
        const w = wordsOf(clean(parts[i]!));
        const said = clean(parts[i]!);
        for (const t of w.length ? spread(w, from, to) : []) {
          words.push({ text: said.slice(t.from, t.to), start: t.start, end: t.end });
        }
      }
    }
    out.push({ start, end, text, ...(words.length ? { words } : {}) });
  }
  return out;
}
const stamp = (t: number, mark: string): string => {
  const ms = Math.max(0, Math.round(t * 1000));
  const two = (n: number): string => String(Math.floor(n)).padStart(2, '0');
  return `${two(ms / 3600000)}:${two((ms / 60000) % 60)}:${two((ms / 1000) % 60)}${mark}${String(ms % 1000).padStart(3, '0')}`;
};
export function writeCues(cues: readonly Cue[], format: 'srt' | 'vtt', words = false): string {
  const vtt = format === 'vtt';
  const safe = (s: string): string => {
    const t = s.replace(/\n\s*\n/g, '\n');
    return vtt ? t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : t;
  };
  const body = (c: Cue): string => {
    if (!vtt || !words || !c.words?.length) {
      return safe(c.text);
    }
    // Only when the words still spell the caption can times go between them.
    let at = 0;
    let out = '';
    for (const [i, w] of c.words.entries()) {
      const k = c.text.indexOf(w.text, at);
      if (k < 0) {
        return safe(c.text);
      }
      out += safe(c.text.slice(at, k)) + (i ? `<${stamp(w.start, '.')}>` : '') + safe(w.text);
      at = k + w.text.length;
    }
    return out + safe(c.text.slice(at));
  };
  const list = [...cues]
    .sort((a, b) => a.start - b.start)
    .map(
      (c, i) =>
        `${vtt ? '' : `${i + 1}\n`}${stamp(c.start, vtt ? '.' : ',')} --> ${stamp(c.end, vtt ? '.' : ',')}\n${body(c)}\n`,
    );
  return (vtt ? 'WEBVTT\n\n' : '') + list.join('\n');
}
