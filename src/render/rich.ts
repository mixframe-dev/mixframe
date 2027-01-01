/** Lays out text whose parts differ: size, weight, color, lists. Every piece says where its characters came from. */
import { CanvasTextMetrics, fontStringFromTextStyle, TextStyle, type TextStyleOptions } from 'pixi.js';
import type { Evaluator } from '../scene/document/evaluator';
import {
  type Glyph,
  glyphsOf,
  type ListLine,
  markersOf,
  runAt,
  type Span,
  type TextCase,
  type TextRun,
  type TextTiming,
} from '../scene/text/rich-text';
import type { DesignBlockId } from '../scene/document/types';
import { shown } from '../scene/document/variables';
import { type LetterPlace, sizeOfText } from './text';

const WEIGHTS: Record<string, string> = {
  thin: '100',
  extraLight: '200',
  light: '300',
  normal: '400',
  medium: '500',
  semiBold: '600',
  bold: '700',
  extraBold: '800',
  heavy: '900',
};
export interface RichSource {
  text: string;
  variables: Readonly<Record<string, string>>;
  runs: readonly TextRun[];
  lists: readonly (ListLine | null)[];
  case: TextCase;
  lines: { underline: boolean; strikethrough: boolean; overline: boolean };
}
export interface Highlight {
  mode: string;
  color: { r: number; g: number; b: number; a: number };
  scale: number;
  box: {
    color: { r: number; g: number; b: number; a: number };
    radius: number;
    padX: number;
    padY: number;
  } | null;
  timings: readonly TextTiming[];
}
export function sourceOf(ev: Evaluator, id: DesignBlockId): RichSource {
  const get = <T>(k: string): T => ev.raw(id, `text/${k}`) as T;
  return {
    text: get('text'),
    variables: Object.fromEntries(Object.entries(ev.state.variables).map(([k, v]) => [k, shown(v)])),
    runs: get<TextRun[]>('runs'),
    lists: get<(ListLine | null)[]>('lists'),
    case: get<TextCase>('case'),
    lines: { underline: get('underline'), strikethrough: get('strikethrough'), overline: get('overline') },
  };
}
export function highlightOf(ev: Evaluator, id: DesignBlockId, t: number): Highlight | null {
  const mode = ev.raw<string>(id, 'text/highlight/mode');
  const timings = ev.raw<TextTiming[]>(id, 'text/timings');
  if (mode === 'None' || !timings.length) {
    return null;
  }
  const n = (k: string): number => ev.num(id, `text/highlight/${k}`, t);
  const size = sizeOfText(ev, id, t);
  return {
    mode,
    timings,
    color: ev.color(id, 'text/highlight/color', t),
    scale: n('scale'),
    box: ev.raw<boolean>(id, 'text/highlight/box')
      ? {
          color: ev.color(id, 'text/highlight/boxColor', t),
          radius: n('boxRadius') * size,
          padX: 0.13 * size,
          padY: 0.02 * size,
        }
      : null,
  };
}
/** Text that needs drawing in pieces. Everything else is drawn as one. */
export const isRich = (s: RichSource, lit: boolean): boolean =>
  lit ||
  s.runs.length > 0 ||
  s.lists.some((l) => l && l.style !== 'None') ||
  s.lines.underline ||
  s.lines.strikethrough ||
  s.lines.overline;

/** A stretch drawn with one style. `at` and `to` are places in the stored text; a list marker has `at` -1. */
export interface Piece extends LetterPlace {
  at: number;
  to: number;
  span: Span;
  style: TextStyleOptions;
  lines: LetterPlace['lines'];
  baseline: number;
  size: number;
  box: { x: number; y: number; width: number; height: number };
}
export interface RichLayout {
  pieces: Piece[];
  width: number;
  height: number;
  rows: number;
  /** A word had to be cut in two to fit. */
  broken: boolean;
}

let pen: OffscreenCanvasRenderingContext2D | null = null;
const canDraw = typeof OffscreenCanvas !== 'undefined';
/** Width with the spacing after every letter, as Pixi draws it. */
function widthOf(text: string, font: string, size: number): number {
  if (!canDraw) {
    return text.length * size * 0.55;
  }
  pen ??= new OffscreenCanvas(1, 1).getContext('2d')!;
  if (pen.font !== font) {
    pen.font = font;
  }
  return pen.measureText(text).width;
}
interface Face {
  style: TextStyleOptions;
  font: string;
  size: number;
  spacing: number;
  above: number;
  below: number;
}

export function layoutRich(
  source: RichSource,
  base: TextStyleOptions,
  wrap: number | null,
  split: boolean,
): RichLayout {
  const glyphs = glyphsOf(source.text, source.variables, source.runs, source.case);
  const faces = new Map<TextRun | null, Face>();
  const ratio = (base.lineHeight as number) / (base.fontSize as number);
  const faceOf = (at: number): [Face, TextRun | null] => {
    const run = at < 0 ? null : (runAt(source.runs, at) ?? null);
    let f = faces.get(run);
    if (!f) {
      const size = (base.fontSize as number) * (run?.size ?? 1);
      const spacing =
        run?.spacing === undefined
          ? ((base.letterSpacing as number) / (base.fontSize as number)) * size
          : run.spacing * size;
      const lineHeight = size * ratio;
      const style: TextStyleOptions = {
        ...base,
        fontSize: size,
        letterSpacing: spacing,
        lineHeight,
        wordWrap: false,
        align: 'left',
        ...(run?.typeface ? { fontFamily: run.typeface.name } : {}),
        ...(run?.weight ? { fontWeight: (WEIGHTS[run.weight] ?? '400') as never } : {}),
        ...(run?.style ? { fontStyle: run.style as never } : {}),
      };
      const font = canDraw ? fontStringFromTextStyle(new TextStyle(style)) : '';
      const m = canDraw ? CanvasTextMetrics.measureFont(font) : { ascent: size * 0.9, fontSize: size * 1.15 };
      const above = m.ascent + (lineHeight - m.fontSize) / 2;
      f = { style, font, size, spacing, above, below: lineHeight - above };
      faces.set(run, f);
    }
    return [f, run];
  };
  // Stretches of one style within a word or a space.
  interface Bit {
    text: string;
    glyphs: Glyph[];
    face: Face;
    run: TextRun | null;
    width: number;
  }
  const bitsOf = (list: Glyph[]): Bit[] => {
    const out: Bit[] = [];
    for (const g of list) {
      const [face, run] = faceOf(g.at);
      const last = out[out.length - 1];
      if (last && last.face === face) {
        last.text += g.text;
        last.glyphs.push(g);
      } else {
        out.push({ text: g.text, glyphs: [g], face, run, width: 0 });
      }
    }
    for (const b of out) {
      b.width = widthOf(b.text, b.face.font, b.face.size) + b.face.spacing * b.glyphs.length;
    }
    return out;
  };
  const sum = (bits: Bit[]): number => bits.reduce((w, b) => w + b.width, 0);
  interface Row {
    words: { bits: Bit[]; space: boolean }[];
    width: number;
    indent: number;
    marker: string | null;
    blank: Face;
  }
  const rows: Row[] = [];
  const paragraphs: Glyph[][] = [[]];
  for (const g of glyphs) {
    if (g.text === '\n' || g.text === '\r\n') {
      paragraphs.push([]);
    } else {
      paragraphs[paragraphs.length - 1]!.push(g);
    }
  }
  const markers = markersOf(paragraphs.length, source.lists);
  let end = 0;
  let broken = false;
  paragraphs.forEach((p, n) => {
    const marker = markers[n]!;
    const [first] = faceOf(p[0]?.at ?? Math.max(0, end - 1));
    const indent =
      marker === null
        ? 0
        : first.size * (0.4 + 1.1 * (source.lists[n]?.level ?? 0)) +
          Math.max(
            first.size * 0.6,
            ...markers.map((m) => (m === null ? 0 : widthOf(m, first.font, first.size))),
          );
    const room = wrap === null ? Infinity : Math.max(1, wrap - indent);
    end = (p[p.length - 1]?.at ?? end) + 1;
    let row: Row = { words: [], width: 0, indent, marker, blank: first };
    const next = (): void => {
      rows.push(row);
      row = { words: [], width: 0, indent, marker: null, blank: first };
    };
    const words: { list: Glyph[]; space: boolean }[] = [];
    for (const g of p) {
      const space = !g.text.trim() && g.text !== '\u00a0';
      const last = words[words.length - 1];
      if (last && last.space === space) {
        last.list.push(g);
      } else {
        words.push({ list: [g], space });
      }
    }
    for (const w of words) {
      const bits = bitsOf(w.list);
      const width = sum(bits);
      if (w.space) {
        row.words.push({ bits, space: true });
        row.width += width;
        continue;
      }
      if (row.width + width > room + 0.01 && row.words.some((x) => !x.space)) {
        next();
      }
      if (width <= room + 0.01) {
        row.words.push({ bits, space: false });
        row.width += width;
        continue;
      }
      // Longer than a line: break between letters.
      broken = true;
      let part: Glyph[] = [];
      for (const g of w.list) {
        if (part.length && sum(bitsOf([...part, g])) > room - row.width) {
          const b = bitsOf(part);
          row.words.push({ bits: b, space: false });
          row.width += sum(b);
          next();
          part = [];
        }
        part.push(g);
      }
      if (part.length) {
        const b = bitsOf(part);
        row.words.push({ bits: b, space: false });
        row.width += sum(b);
      }
    }
    rows.push(row);
  });
  const ink = (r: Row): number => {
    let w = r.width;
    for (let i = r.words.length - 1; i >= 0 && r.words[i]!.space; i--) {
      w -= sum(r.words[i]!.bits);
    }
    return w + r.indent;
  };
  const widest = Math.max(0, ...rows.map(ink));
  const pieces: Piece[] = [];
  let y = 0;
  let word = -1;
  let index = 0;
  rows.forEach((r, line) => {
    const used = r.words.flatMap((w) => w.bits.map((b) => b.face));
    const all = used.length ? used : [r.blank];
    const above = Math.max(...all.map((f) => f.above));
    const height = above + Math.max(...all.map((f) => f.below));
    const width = ink(r);
    const left = base.align === 'center' ? (widest - width) / 2 : base.align === 'right' ? widest - width : 0;
    let x = left + r.indent;
    const put = (
      text: string,
      at: number,
      to: number,
      px: number,
      w: number,
      face: Face,
      run: TextRun | null,
      own: number,
      count: boolean,
    ): Piece => {
      const { from: _, to: __, ...span } = run ?? { from: 0, to: 0 };
      const p: Piece = {
        text,
        x: px,
        y: y + above - face.above,
        width: w,
        height: face.above + face.below,
        index: count ? index++ : index,
        count: 0,
        word: own,
        words: 0,
        line,
        lines: rows.length,
        wordX: 0,
        lineX: left + width / 2,
        at,
        to,
        span,
        style: face.style,
        baseline: y + above,
        size: face.size,
        box: { x: 0, y: y + above - face.size * 0.98, width: 0, height: face.size * 1.26 },
      };
      pieces.push(p);
      return p;
    };
    if (r.marker !== null) {
      put(
        r.marker,
        -1,
        -1,
        x - r.blank.size * 0.4 - widthOf(r.marker, r.blank.font, r.blank.size),
        widthOf(r.marker, r.blank.font, r.blank.size),
        r.blank,
        null,
        Math.max(0, word + 1),
        false,
      );
    }
    for (const w of r.words) {
      if (w.space) {
        // Spaces are drawn only for the lines under or through them.
        for (const b of w.bits) {
          put(
            b.text,
            b.glyphs[0]!.at,
            b.glyphs[b.glyphs.length - 1]!.at + 1,
            x,
            b.width,
            b.face,
            b.run,
            -1,
            false,
          );
          x += b.width;
        }
        continue;
      }
      word++;
      const first = pieces.length;
      const from = x;
      for (const b of w.bits) {
        const until = (i: number): number =>
          b.glyphs[i + 1]?.at ?? b.glyphs[i]!.at + Math.max(1, b.glyphs[i]!.text.length);
        if (split) {
          let before = '';
          let n = 0;
          for (const [i, g] of b.glyphs.entries()) {
            const own = widthOf(g.text, b.face.font, b.face.size);
            const stop = widthOf(before + g.text, b.face.font, b.face.size) + b.face.spacing * n;
            before += g.text;
            n++;
            put(g.text, g.at, until(i), x + stop - own, own + b.face.spacing, b.face, b.run, word, true);
          }
        } else {
          put(b.text, b.glyphs[0]!.at, until(b.glyphs.length - 1), x, b.width, b.face, b.run, word, true);
        }
        x += b.width;
      }
      const size = Math.max(...w.bits.map((b) => b.face.size));
      const whole = {
        x: from,
        y: y + above - size * 0.98,
        width: x - from - (w.bits[w.bits.length - 1]?.face.spacing ?? 0),
        height: size * 1.26,
      };
      for (let i = first; i < pieces.length; i++) {
        pieces[i]!.wordX = from + whole.width / 2;
        pieces[i]!.box = whole;
      }
    }
    y += height;
  });
  for (const p of pieces) {
    p.count = Math.max(1, index);
    p.words = Math.max(1, word + 1);
  }
  return { pieces, width: widest, height: y, rows: rows.length, broken };
}

/** 'now' while a word is spoken, 'past' after, 'next' before. A pause keeps the last word lit until the next one starts. */
export function spoken(
  timings: readonly TextTiming[],
  at: number,
  to: number,
  t: number,
): 'past' | 'now' | 'next' {
  const i = timings.findIndex((w) => w.from < to && w.to > at);
  if (i < 0) {
    return 'next';
  }
  const w = timings[i]!;
  const follows = timings[i + 1]?.start ?? w.end;
  return t < w.start - 1e-6
    ? 'next'
    : t < Math.max(w.end, Math.min(follows, w.end + 0.35)) - 1e-6
      ? 'now'
      : 'past';
}
/** How far a word has grown to its highlighted size, with a quick rise and fall. */
export function lift(timings: readonly TextTiming[], at: number, to: number, t: number): number {
  const w = timings.find((x) => x.from < to && x.to > at);
  if (!w) {
    return 0;
  }
  const up = Math.min(1, Math.max(0, (t - w.start) / 0.09));
  const down = Math.min(1, Math.max(0, 1 - (t - Math.max(w.end, w.start + 0.09)) / 0.12));
  const e = (x: number): number => x * x * (3 - 2 * x);
  return e(up) * e(down);
}
