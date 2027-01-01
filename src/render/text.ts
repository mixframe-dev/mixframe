import { CanvasTextMetrics, fontStringFromTextStyle, TextStyle, type TextStyleOptions } from 'pixi.js';
import type { Evaluator, MeasureText } from '../scene/document/evaluator';
import { cased, type TextCase } from '../scene/text/rich-text';
import { shown } from '../scene/document/variables';
import { highlightOf, isRich, layoutRich, sourceOf } from './rich';
import type { Color, DesignBlockId, SceneState, Typeface } from '../scene/document/types';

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
export const hex = (c: Color): number =>
  (Math.round(c.r * 255) << 16) | (Math.round(c.g * 255) << 8) | Math.round(c.b * 255);

export const textOf = (state: SceneState, raw: string): string =>
  raw.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (all, key: string) =>
    state.variables[key] === undefined ? all : shown(state.variables[key]!),
  );
/** What a plain text block shows: variables filled in, capitals applied. */
export const shownText = (ev: Evaluator, id: DesignBlockId): string => {
  const c = ev.raw<TextCase>(id, 'text/case');
  const t = textOf(ev.state, ev.raw<string>(id, 'text/text'));
  return c === 'Normal' ? t : cased(t, c);
};

const fitted = new Map<string, number>();
/** The font size, or as much of it as fits when the text shrinks to its box. */
export function sizeOfText(ev: Evaluator, id: DesignBlockId, local: number): number {
  const most = ev.num(id, 'text/fontSize', local);
  if (
    !ev.raw<boolean>(id, 'text/automaticFontSizeEnabled') ||
    ev.raw<string>(id, 'width/mode') === 'Auto' ||
    ev.raw<string>(id, 'height/mode') === 'Auto'
  ) {
    return most;
  }
  const width = ev.num(id, 'width', local);
  const height = ev.num(id, 'height', local);
  const source = sourceOf(ev, id);
  const style = styleOf(ev, id, local, width, 100);
  const key = JSON.stringify([source, style, width, height, most]);
  const known = fitted.get(key);
  if (known !== undefined) {
    return known;
  }
  const fits = (size: number): boolean => {
    const l = layoutRich(source, { ...styleOf(ev, id, local, width, size) }, width, false);
    return l.height <= height + 0.5 && !l.broken;
  };
  let low = Math.min(4, most);
  let high = most;
  if (fits(most)) {
    low = most;
  } else {
    for (let i = 0; i < 9; i++) {
      const mid = (low + high) / 2;
      if (fits(mid)) {
        low = mid;
      } else {
        high = mid;
      }
    }
  }
  if (fitted.size > 500) {
    fitted.clear();
  }
  fitted.set(key, low);
  return low;
}
export function styleOf(
  ev: Evaluator,
  id: DesignBlockId,
  local: number,
  wrapWidth: number | null,
  given?: number,
): TextStyleOptions {
  const align = ev.raw<string>(id, 'text/horizontalAlignment');
  const size = given ?? sizeOfText(ev, id, local);
  return {
    fontFamily: ev.raw<Typeface>(id, 'text/typeface').name,
    fontSize: size,
    fontWeight: (WEIGHTS[ev.raw<string>(id, 'text/fontWeight')] ?? '400') as never,
    fontStyle: ev.raw<string>(id, 'text/fontStyle') as never,
    letterSpacing: ev.num(id, 'text/letterSpacing', local) * size,
    lineHeight: ev.num(id, 'text/lineHeight', local) * size,
    align: align === 'Center' ? 'center' : align === 'Right' ? 'right' : 'left',
    wordWrap: wrapWidth !== null,
    wordWrapWidth: Math.max(1, wrapWidth ?? 1),
    breakWords: true,
    whiteSpace: 'pre-line',
  };
}

/** Where one letter sits in a block of text. `wordX` and `lineX` are the middles of its word and line. */
export interface LetterPlace {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  index: number;
  count: number;
  word: number;
  words: number;
  line: number;
  lines: number;
  wordX: number;
  lineX: number;
}
const segments =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
let pen: OffscreenCanvasRenderingContext2D | null = null;
/** Split text the way it is laid out as a whole, kerning included. */
export function layoutLetters(text: string, options: TextStyleOptions): LetterPlace[] {
  const style = new TextStyle(options);
  const m = CanvasTextMetrics.measureText(text, style);
  const spacing = style.letterSpacing;
  const out: LetterPlace[] = [];
  pen ??= new OffscreenCanvas(1, 1).getContext('2d')!;
  pen.font = fontStringFromTextStyle(style);
  let index = 0;
  let word = -1;
  m.lines.forEach((line, row) => {
    const width = m.lineWidths[row]!;
    const left =
      style.align === 'center'
        ? (m.maxLineWidth - width) / 2
        : style.align === 'right'
          ? m.maxLineWidth - width
          : 0;
    const parts = segments ? [...segments.segment(line)].map((s) => s.segment) : [...line];
    let before = '';
    let n = 0;
    let inWord = false;
    let first = out.length;
    const close = (): void => {
      if (first < out.length) {
        const a = out[first]!;
        const b = out[out.length - 1]!;
        const mid = (a.x + b.x + b.width) / 2;
        for (let i = first; i < out.length; i++) {
          out[i]!.wordX = mid;
        }
      }
    };
    for (const g of parts) {
      // Kerning belongs to the letter it pulls in.
      const own = pen!.measureText(g).width;
      const end = pen!.measureText(before + g).width + spacing * n;
      const x = end - own;
      before += g;
      n++;
      if (!g.trim()) {
        if (inWord) {
          close();
        }
        inWord = false;
        continue;
      }
      if (!inWord) {
        word++;
        inWord = true;
        first = out.length;
      }
      out.push({
        text: g,
        x: left + x,
        y: row * m.lineHeight,
        width: end - x,
        height: m.lineHeight,
        index: index++,
        count: 0,
        word,
        words: 0,
        line: row,
        lines: m.lines.length,
        wordX: 0,
        lineX: left + width / 2,
      });
    }
    if (inWord) {
      close();
    }
  });
  for (const g of out) {
    g.count = index;
    g.words = word + 1;
  }
  return out;
}

/** A page keeps its fonts on `document`, a worker and Node on the global itself. */
export const fontSet = (): FontFaceSet =>
  (globalThis as unknown as { fonts?: FontFaceSet }).fonts ?? document.fonts;
const canMeasure = typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined';
/** Cached text sizes. Call `clear` when a font arrives. */
export class TextMeasurer {
  private cache = new Map<string, { width: number; height: number }>();
  constructor(private readonly ev: () => Evaluator) {}
  clear(): void {
    this.cache.clear();
    fitted.clear();
  }

  measure: MeasureText = (state, id, time, wrapWidth) => {
    const ev = this.ev();
    const text = shownText(ev, id) || ' ';
    const style = styleOf(ev, id, time, wrapWidth);
    const source = sourceOf(ev, id);
    const rich = isRich(source, highlightOf(ev, id, time) !== null);
    const key = JSON.stringify(rich ? [source, style, wrapWidth] : [text, style]);
    let size = this.cache.get(key);
    if (!size) {
      if (rich) {
        const m = layoutRich(source.text ? source : { ...source, text: ' ' }, style, wrapWidth, false);
        size = { width: wrapWidth ?? m.width, height: m.height };
      } else if (canMeasure) {
        const m = CanvasTextMetrics.measureText(text, new TextStyle(style));
        size = { width: wrapWidth ?? m.maxLineWidth, height: m.lines.length * m.lineHeight };
      } else {
        // No canvas (unit tests, scripts): a plain estimate keeps layout working.
        const lines = text.split('\n');
        size = {
          width: wrapWidth ?? Math.max(...lines.map((l) => l.length)) * (style.fontSize as number) * 0.55,
          height: lines.length * (style.lineHeight as number),
        };
      }
      if (this.cache.size > 2000) {
        this.cache.clear();
      }
      this.cache.set(key, size);
    }
    return size;
  };
}

const faces = new Map<string, Promise<void>>();
/** Load the font files a scene uses. Resolves true when something new arrived. */
export async function loadFonts(state: SceneState, resolve: (uri: string) => string): Promise<boolean> {
  if (typeof document === 'undefined') {
    return false;
  }
  const jobs: Promise<void>[] = [];
  let fresh = false;
  for (const b of Object.values(state.blocks)) {
    for (const typeface of [
      b.props['text/typeface'] as Typeface | undefined,
      ...((b.props['text/runs'] as { typeface?: Typeface }[] | undefined) ?? []).map((r) => r.typeface),
    ]) {
      for (const font of typeface?.fonts ?? []) {
        const key = `${typeface!.name}|${font.uri}`;
        let job = faces.get(key);
        if (!job) {
          fresh = true;
          const face = new FontFace(typeface!.name, `url("${resolve(font.uri)}")`, {
            weight: WEIGHTS[font.weight ?? 'normal'] ?? '400',
            style: font.style ?? 'normal',
          });
          job = face
            .load()
            .then((f) => void fontSet().add(f))
            .catch(() => void faces.delete(key));
          faces.set(key, job);
        }
        jobs.push(job);
      }
    }
  }
  await Promise.all(jobs);
  return fresh;
}
