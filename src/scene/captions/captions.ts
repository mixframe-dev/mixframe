/**
 * Captions: a track of short texts that share one look. Each knows when its words are spoken, so they can
 * light up in time. Stored as ordinary text clips, so everything that works on text works on them.
 */
import type { Edits } from '../edits';
import { EngineError } from '../../core/errors';
import type { SceneEngine } from '../engine';
import { type Cue, parseCues, spread, type TextTiming, wordsOf, writeCues } from '../text/rich-text';
import type { Color, DesignBlockId, PropertyValue } from '../document/types';

type Id = DesignBlockId;
export type { Cue } from '../text/rich-text';
export interface CaptionStyle {
  id: string;
  label: string;
  /** Text properties. Sizes are for a 1080-pixel short side. */
  values: Record<string, PropertyValue>;
  color: Color;
  animation?: { type: string; duration: number; values?: Record<string, PropertyValue> };
}
export interface CaptionRules {
  /** The most words in one caption. */
  words?: number;
  /** The most letters. */
  letters?: number;
  /** A pause this long starts a new one. */
  gap?: number;
  /** The longest one may stay, in seconds. */
  seconds?: number;
}
export const CAPTION_KIND = 'caption';
export const CAPTION_TRACK = 'captionTrack';
const STYLE = 'captions/style';
const MOTION = 'captions/motion';
const SPOT = 'captions/spot';

const hex = (h: string, a = 1): Color => ({
  r: parseInt(h.slice(1, 3), 16) / 255,
  g: parseInt(h.slice(3, 5), 16) / 255,
  b: parseInt(h.slice(5, 7), 16) / 255,
  a,
});
const SANS = { name: 'Inter, "Helvetica Neue", Arial, sans-serif', fonts: [] };
const TIGHT = { name: '"Arial Narrow", "Helvetica Neue Condensed", Impact, sans-serif', fonts: [] };
const SERIF = { name: 'Georgia, "Times New Roman", serif', fonts: [] };
const plate = (c: Color, x: number, y: number, r: number): Record<string, PropertyValue> => ({
  'backgroundColor/enabled': true,
  'backgroundColor/color': c,
  'backgroundColor/paddingLeft': x,
  'backgroundColor/paddingRight': x,
  'backgroundColor/paddingTop': y,
  'backgroundColor/paddingBottom': y,
  'backgroundColor/cornerRadius': r,
});
const edge = (c: string, w: number): Record<string, PropertyValue> => ({
  'stroke/enabled': true,
  'stroke/color': hex(c),
  'stroke/width': w,
});
const shade = (c: Color, y: number, blur: number): Record<string, PropertyValue> => ({
  'dropShadow/enabled': true,
  'dropShadow/color': c,
  'dropShadow/offset/x': 0,
  'dropShadow/offset/y': y,
  'dropShadow/blurRadius/x': blur,
  'dropShadow/blurRadius/y': blur,
});
const lit = (
  mode: string,
  color: string,
  more: Record<string, PropertyValue> = {},
): Record<string, PropertyValue> => ({
  'text/highlight/mode': mode,
  'text/highlight/color': hex(color),
  ...more,
});
const box = (c: string): Record<string, PropertyValue> => ({
  'text/highlight/box': true,
  'text/highlight/boxColor': hex(c),
});
const look = (
  id: string,
  label: string,
  size: number,
  weight: string,
  color: string,
  values: Record<string, PropertyValue>,
  animation?: CaptionStyle['animation'],
): CaptionStyle => ({
  id,
  label,
  color: hex(color),
  values: {
    'text/typeface': SANS,
    'text/fontSize': size,
    'text/fontWeight': weight,
    'text/lineHeight': 1.18,
    ...values,
  },
  ...(animation ? { animation } : {}),
});
/** Ways for captions to come in. `Look` is whatever the style brings. */
export const CAPTION_MOTIONS: { id: string; label: string; animation?: CaptionStyle['animation'] | null }[] =
  [
    { id: 'look', label: 'As the style has it' },
    { id: 'none', label: 'None', animation: null },
    {
      id: 'words',
      label: 'Words as they are spoken',
      animation: {
        type: 'letters_text',
        duration: 0.22,
        values: {
          textAnimationFollowTextTimings: true,
          'animation/letters_text/unit': 'Word',
          'animation/letters_text/y': 0.35,
          'animation/letters_text/opacity': 0,
        },
      },
    },
    {
      id: 'bounce',
      label: 'Words popping in',
      animation: {
        type: 'letters_text',
        duration: 0.28,
        values: {
          textAnimationFollowTextTimings: true,
          animationEasing: 'EaseOutBack',
          'animation/letters_text/unit': 'Word',
          'animation/letters_text/y': 0,
          'animation/letters_text/scale': 0.3,
          'animation/letters_text/opacity': 0,
        },
      },
    },
    {
      id: 'type',
      label: 'Typed as spoken',
      animation: { type: 'typewriter_text', duration: 0.1, values: { textAnimationFollowTextTimings: true } },
    },
    { id: 'pop', label: 'Pop', animation: { type: 'pop', duration: 0.18 } },
    { id: 'fade', label: 'Fade', animation: { type: 'fade', duration: 0.2 } },
    {
      id: 'rise',
      label: 'Rise',
      animation: {
        type: 'pan',
        duration: 0.25,
        values: { 'animation/pan/direction': -Math.PI / 2, 'animation/pan/distance': 0.03 },
      },
    },
  ];
/** Everything a look decides, at its plain value. A look starts from these, so nothing of the last one stays behind. */
const PLAIN: Record<string, PropertyValue> = {
  'text/typeface': SANS,
  'text/fontSize': 58,
  'text/fontWeight': 'bold',
  'text/fontStyle': 'normal',
  'text/letterSpacing': 0,
  'text/lineHeight': 1.18,
  'text/case': 'Normal',
  'text/horizontalAlignment': 'Center',
  'text/underline': false,
  'text/strikethrough': false,
  'text/overline': false,
  'text/highlight/mode': 'None',
  'text/highlight/color': hex('#ffd93d'),
  'text/highlight/scale': 1,
  'text/highlight/box': false,
  'text/highlight/boxColor': hex('#ff5470'),
  'text/highlight/boxRadius': 0.18,
  'backgroundColor/enabled': false,
  'backgroundColor/color': hex('#000000', 0.6),
  'backgroundColor/paddingLeft': 16,
  'backgroundColor/paddingRight': 16,
  'backgroundColor/paddingTop': 8,
  'backgroundColor/paddingBottom': 8,
  'backgroundColor/cornerRadius': 0,
  'stroke/enabled': false,
  'stroke/color': hex('#000000'),
  'stroke/width': 4,
  'dropShadow/enabled': false,
  'dropShadow/color': hex('#000000', 0.5),
  'dropShadow/offset/x': 0,
  'dropShadow/offset/y': 0,
  'dropShadow/blurRadius/x': 8,
  'dropShadow/blurRadius/y': 8,
  opacity: 1,
};
const LENGTHS =
  /^(text\/fontSize|stroke\/width|backgroundColor\/(padding|corner).*|dropShadow\/(offset|blurRadius)\/.)$/;
export const CAPTION_STYLES: CaptionStyle[] = [
  look('classic', 'Classic', 54, 'semiBold', '#ffffff', plate(hex('#000000', 0.78), 24, 10, 10)),
  look('clean', 'Clean', 56, 'semiBold', '#ffffff', shade(hex('#000000', 0.75), 3, 12)),
  look('karaoke', 'Karaoke', 68, 'extraBold', '#ffffff', {
    ...lit('Spoken', '#ffd93d'),
    ...edge('#000000', 5),
  }),
  look('spotlight', 'Spotlight', 68, 'extraBold', '#ffffff', {
    ...lit('Word', '#5ef38c', { 'text/highlight/scale': 1.07 }),
    ...edge('#000000', 5),
  }),
  look('box', 'Word box', 66, 'extraBold', '#ffffff', {
    ...lit('Word', '#ffffff'),
    ...box('#7c5cff'),
    ...shade(hex('#000000', 0.6), 3, 12),
  }),
  look(
    'punch',
    'Punch',
    96,
    'heavy',
    '#ffffff',
    {
      'text/typeface': TIGHT,
      'text/case': 'Uppercase',
      ...lit('Word', '#ffe14d', { 'text/highlight/scale': 1.08 }),
      ...edge('#000000', 8),
    },
    { type: 'pop', duration: 0.18 },
  ),
  look('reveal', 'One by one', 68, 'bold', '#ffffff', {
    ...lit('Reveal', '#ffffff'),
    ...shade(hex('#000000', 0.7), 3, 14),
  }),
  look('neon', 'Neon', 68, 'bold', '#ffe3f4', {
    ...lit('Word', '#ff7ac6'),
    ...shade(hex('#ff3fa8', 0.95), 0, 28),
  }),
  look('paper', 'Paper', 58, 'bold', '#16171b', {
    ...plate(hex('#ffffff'), 26, 12, 14),
    ...lit('Word', '#e5344f'),
  }),
  look('film', 'Film', 50, 'normal', '#fff3c4', {
    'text/typeface': SERIF,
    'text/fontStyle': 'italic',
    ...shade(hex('#000000', 0.85), 2, 8),
  }),
];

/** Words with their times, grouped into captions. */
export function group(
  words: readonly { text: string; start: number; end: number }[],
  { words: most = Infinity, letters = 42, gap = 0.7, seconds = 6 }: CaptionRules = {},
): Cue[] {
  const out: (Cue & { words: NonNullable<Cue['words']> })[] = [];
  for (const w of words) {
    const text = w.text.trim();
    const last = out[out.length - 1];
    if (!text) {
      continue;
    }
    if (
      last &&
      w.start - last.end < gap &&
      last.words.length < most &&
      last.text.length + 1 + text.length <= letters &&
      w.end - last.start <= seconds &&
      !/[.!?…]["'”’)]*$/.test(last.text)
    ) {
      last.text += ` ${text}`;
      last.end = Math.max(last.end, w.end);
      last.words.push({ text, start: w.start, end: w.end });
    } else {
      out.push({ start: w.start, end: w.end, text, words: [{ text, start: w.start, end: w.end }] });
    }
  }
  return out;
}
/** Word times as places in the caption, from its start. Spread out evenly when nobody said. */
function timingsOf(c: Cue): TextTiming[] {
  const spots = wordsOf(c.text);
  const length = c.end - c.start;
  if (c.words?.length === spots.length) {
    return spots.map((s, i) => ({
      ...s,
      start: Math.min(length, Math.max(0, c.words![i]!.start - c.start)),
      end: Math.min(length, Math.max(0, c.words![i]!.end - c.start)),
    }));
  }
  return spots.length ? spread(spots, 0, length) : [];
}

export class Captions {
  private readonly own: CaptionStyle[] = [];
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {}

  private get b() {
    return this.engine.block;
  }

  // --- looks ---
  styles(): CaptionStyle[] {
    return [...CAPTION_STYLES.filter((s) => !this.own.some((o) => o.id === s.id)), ...this.own];
  }

  /** Add a look of your own, or replace a built-in one with the same id. */
  addStyle(s: CaptionStyle): () => void {
    this.own.splice(this.own.findIndex((o) => o.id === s.id) >>> 0, 1);
    this.own.push(s);
    this.engine.store.emit('state');
    return () => {
      const i = this.own.indexOf(s);
      if (i >= 0) {
        this.own.splice(i, 1);
      }
      this.engine.store.emit('state');
    };
  }

  /** How a track's captions come in: one of `CAPTION_MOTIONS`. */
  motionOf(track: Id): string {
    return this.b.hasMetadata(track, MOTION) ? this.b.getMetadata(track, MOTION) : 'look';
  }

  animate(id: string, track: Id | null = this.current()): void {
    if (track === null) {
      throw new EngineError('There are no captions yet');
    }
    if (!CAPTION_MOTIONS.some((m) => m.id === id)) {
      throw new EngineError(`There is no "${id}". Use ${CAPTION_MOTIONS.map((m) => m.id).join(', ')}`);
    }
    this.b.setMetadata(track, MOTION, id);
    const s = this.styles().find((x) => x.id === this.styleOf(track));
    for (const c of this.list(track)) {
      this.enter(c, s?.animation);
    }
  }

  private enter(id: Id, own: CaptionStyle['animation']): void {
    const { b } = this;
    const track = b.getParent(id);
    const m = CAPTION_MOTIONS.find((x) => x.id === (track === null ? 'look' : this.motionOf(track)));
    const a = m?.animation === undefined ? own : m.animation;
    const now = b.getInAnimation(id);
    if (now !== null) {
      b.destroy(now);
    }
    if (a) {
      const x = b.createAnimation(a.type, true);
      b.setDuration(x, a.duration);
      for (const [key, v] of Object.entries(a.values ?? {})) {
        this.engine.asset.setAny(x, key, v);
      }
      b.setInAnimation(id, x);
    }
  }

  styleOf(track: Id): string | null {
    return this.b.hasMetadata(track, STYLE) ? this.b.getMetadata(track, STYLE) : null;
  }

  // --- finding ---
  is(id: Id): boolean {
    return this.b.isValid(id) && this.b.getKind(id) === CAPTION_KIND;
  }

  tracks(): Id[] {
    const root = this.edits.root();
    return root === null
      ? []
      : this.b
          .getChildren(root)
          .filter(
            (t) =>
              this.b.getKind(t) === CAPTION_TRACK ||
              (this.b.getType(t).endsWith('/track') && this.b.getChildren(t).some((c) => this.is(c))),
          );
  }

  /** The track to work on: the selected caption's, or the first. */
  current(): Id | null {
    const all = this.tracks();
    const s = this.b.findAllSelected().map((x) => this.b.getParent(x));
    return all.find((t) => s.includes(t)) ?? all[0] ?? null;
  }

  list(track: Id): Id[] {
    const ev = this.engine.runtime.evaluator;
    return this.b
      .getChildren(track)
      .filter((c) => this.b.getType(c).endsWith('/text'))
      .sort((a, b) => ev.start(a) - ev.start(b));
  }

  cues(track: Id): Cue[] {
    const ev = this.engine.runtime.evaluator;
    return this.list(track).map((id) => {
      const start = ev.start(id);
      const text = this.b.getString(id, 'text/text');
      return {
        start,
        end: start + ev.duration(id),
        text,
        words: this.b
          .getTextTimings(id)
          .map((w) => ({ text: text.slice(w.from, w.to), start: start + w.start, end: start + w.end })),
      };
    });
  }

  // --- making ---
  /** Captions from cues, on a new track unless one is given. */
  add(
    cues: readonly Cue[],
    o: { style?: string; track?: Id; name?: string } = {},
  ): { track: Id; clips: Id[] } {
    const { b } = this;
    const good = cues.filter((c) => c.text.trim() && c.end > c.start).sort((x, y) => x.start - y.start);
    if (!good.length) {
      throw new EngineError('There is nothing to caption');
    }
    if (o.track !== undefined) {
      this.byHand(o.track);
    }
    const track = o.track ?? this.track(o.name);
    const style = this.find(o.style ?? this.styleOf(track) ?? 'classic');
    const clips: Id[] = [];
    const pattern = o.track === undefined ? null : (this.list(track)[0] ?? null);
    let last = 0;
    for (const [i, c] of good.entries()) {
      // One line at a time: a cue that overlaps the last one waits for it.
      const start = Math.max(c.start, last);
      const end = Math.min(c.end, Math.max(good[i + 1]?.start ?? Infinity, start + 0.2));
      if (end - start < 0.02) {
        continue;
      }
      const id = this.make({ ...c, start, end });
      b.appendChild(track, id);
      this.edits.startAt(id, start);
      this.wear(id, style);
      if (pattern !== null) {
        this.copyLook(pattern, id);
      }
      clips.push(id);
      last = end;
    }
    b.setMetadata(track, STYLE, style.id);
    for (const id of clips) {
      this.lay(id);
    }
    return { track, clips };
  }

  private track(name = 'Captions'): Id {
    const t = this.edits.newTrack();
    this.b.setName(t, name);
    this.b.setKind(t, CAPTION_TRACK);
    return t;
  }

  private make(c: Cue): Id {
    const { b } = this;
    const id = b.create('text', true);
    b.setFill(id, b.createFill('color', true));
    b.setKind(id, CAPTION_KIND);
    b.setString(id, 'text/text', c.text.trim());
    b.setDuration(id, c.end - c.start);
    b.setTextTimings(id, timingsOf({ ...c, text: c.text.trim() }));
    return id;
  }

  /** An empty caption after the last one, or at a time. */
  insert(at: number, text = 'New caption', track: Id | null = this.current()): Id {
    if (track === null) {
      return this.add([{ start: at, end: at + 2, text }]).clips[0]!;
    }
    this.byHand(track);
    const cues = this.cues(track);
    const inside = cues.find((c) => at >= c.start - 0.01 && at < c.end - 0.01);
    const start = inside ? inside.end : at;
    const next = cues.find((c) => c.start >= start - 0.01);
    const end = Math.min(start + 2, next?.start ?? Infinity);
    if (end - start < 0.1) {
      throw new EngineError('There is no room for a caption here');
    }
    return this.add([{ start, end, text }], { track }).clips[0]!;
  }

  /** One caption of a track that follows the sound. @internal */
  spoken(c: Cue, track: Id, pattern: Id | null): Id {
    const id = this.make(c);
    this.b.appendChild(track, id);
    this.edits.startAt(id, c.start);
    this.wear(id, this.find(this.styleOf(track) ?? 'classic'));
    if (pattern !== null) {
      this.copyLook(pattern, id);
    }
    return id;
  }

  private follows(track: Id | null): boolean {
    return this.edits.spoken.isLinked(track);
  }

  private byHand(track: Id | null): void {
    if (this.follows(track)) {
      throw new EngineError(
        'These captions follow the sound, so their times can’t be changed here. Unlink them first',
      );
    }
  }

  parse(source: string): Cue[] {
    const c = parseCues(source);
    if (!c.length) {
      throw new EngineError('No captions were found in that file');
    }
    return c;
  }

  /** Captions that belong to no track yet. @internal */
  loose(source: string): Id[] {
    const style = this.find('classic');
    return this.parse(source).map((c) => {
      const id = this.make(c);
      this.wear(id, style);
      this.b.setTimeOffset(id, c.start);
      return id;
    });
  }

  /** A subtitle file from the captions, one track at a time. `words` keeps word times, which only WebVTT can hold. */
  write(track: Id, format: 'srt' | 'vtt' = 'srt', words = false): string {
    return writeCues(this.cues(track), format, words);
  }

  // --- looks on clips ---
  private find(id: string): CaptionStyle {
    const s = this.styles().find((x) => x.id === id);
    if (!s) {
      throw new EngineError(
        `There is no caption style "${id}". Use ${this.styles()
          .map((x) => x.id)
          .join(', ')}`,
      );
    }
    return s;
  }

  private scale(): number {
    const p = this.edits.page()!;
    const w = this.b.getWidth(p);
    const h = this.b.getHeight(p);
    return (Math.min(w, h) / 1080) * (h > w ? 1.05 : 1);
  }

  /** Put a look on a whole track, or on the clips given. */
  style(id: string, track: Id | null = this.current(), clips?: Id[]): void {
    const s = this.find(id);
    if (track === null) {
      throw new EngineError('There are no captions yet');
    }
    for (const c of clips ?? this.list(track)) {
      this.wear(c, s);
      this.lay(c);
    }
    if (!clips) {
      this.b.setMetadata(track, STYLE, s.id);
    }
  }

  private wear(id: Id, s: CaptionStyle): void {
    const { b } = this;
    const k = this.scale();
    for (const [key, v] of Object.entries({ ...PLAIN, ...s.values })) {
      if (b.getTimedKeyframes(id, key).length) {
        b.removeKeyframes(id, key);
      }
      this.engine.asset.setAny(id, key, LENGTHS.test(key) ? (v as number) * k : v);
    }
    if (b.getStruct(id, 'text/runs') && (b.getStruct(id, 'text/runs') as unknown[]).length) {
      b.setStruct(id, 'text/runs', []);
    }
    b.setFillSolidColor(id, s.color.r, s.color.g, s.color.b, s.color.a);
    this.enter(id, s.animation);
  }

  private copyLook(from: Id, to: Id): void {
    const { b } = this;
    for (const key of Object.keys(PLAIN)) {
      this.engine.asset.setAny(to, key, structuredClone(this.engine.runtime.evaluator.raw(from, key)));
    }
    const [red, green, blue, alpha] = b.getFillSolidColor(from);
    b.setFillSolidColor(to, red, green, blue, alpha);
    for (const [get, set] of [
      ['getInAnimation', 'setInAnimation'],
      ['getOutAnimation', 'setOutAnimation'],
      ['getLoopAnimation', 'setLoopAnimation'],
    ] as const) {
      const old = b[get](to);
      const a = b[get](from);
      if (old !== null) {
        b.destroy(old);
      }
      if (a !== null) {
        b[set](to, b.duplicate(a, false));
      }
    }
  }

  /** Make the rest of its track look like one caption, and sit in the same place. */
  match(id: Id): void {
    const track = this.b.getParent(id);
    if (track === null) {
      return;
    }
    this.b.setMetadata(track, SPOT, JSON.stringify(this.spotOf(id)));
    for (const c of this.list(track)) {
      if (c !== id) {
        this.copyLook(id, c);
      }
      this.lay(c);
    }
  }

  // --- place ---
  private spotOf(id: Id): { x: number; y: number; hold: number } {
    const { b } = this;
    const p = this.edits.page()!;
    const w = b.getWidth(p);
    const h = b.getHeight(p);
    const top = b.getFloat(id, 'position/y');
    const tall = b.getFrameHeight(id);
    const middle = (top + tall / 2) / h;
    const hold = middle < 0.34 ? 0 : middle > 0.66 ? 1 : 0.5;
    return {
      x: (b.getFloat(id, 'position/x') + b.getFrameWidth(id) / 2) / w,
      y: (top + tall * hold) / h,
      hold,
    };
  }

  /** Where the track's captions sit: a point in the frame, and which edge of the text holds on to it. */
  place(track: Id, spot?: { x: number; y: number; hold: number }): { x: number; y: number; hold: number } {
    if (spot) {
      this.b.setMetadata(track, SPOT, JSON.stringify(spot));
      for (const c of this.list(track)) {
        this.lay(c);
      }
      return spot;
    }
    return this.b.hasMetadata(track, SPOT)
      ? JSON.parse(this.b.getMetadata(track, SPOT))
      : { x: 0.5, y: 0.9, hold: 1 };
  }

  /** Center a caption on its spot, on as many lines as it needs. */
  lay(id: Id): void {
    const { b } = this;
    const page = this.edits.page();
    const track = b.getParent(id);
    if (page === null || track === null) {
      return;
    }
    const w = b.getWidth(page);
    const h = b.getHeight(page);
    const s = this.place(track);
    const room = w * Math.min(0.86, 2 * Math.min(s.x, 1 - s.x));
    b.setWidthMode(id, 'Auto');
    b.setHeightMode(id, 'Auto');
    if (b.getFrameWidth(id) > room) {
      // Two even lines read better than a full one and a leftover word.
      const all = b.getFrameWidth(id);
      const lines = Math.ceil(all / room);
      const even = Math.min(room, (all / lines) * 1.14);
      b.setWidthMode(id, 'Absolute');
      b.setWidth(id, even);
      const tall = b.getFrameHeight(id);
      b.setWidth(id, room);
      if (tall <= b.getFrameHeight(id) + 0.5) {
        b.setWidth(id, even);
      }
    }
    b.setPosition(id, w * s.x - b.getFrameWidth(id) / 2, h * s.y - b.getFrameHeight(id) * s.hold);
  }

  // --- editing ---
  text(id: Id, text: string): void {
    this.b.replaceText(id, text);
    this.lay(id);
  }

  /** Start or end, keeping clear of the captions beside it. Words keep their moment. */
  retime(id: Id, start: number, end: number): void {
    const { b } = this;
    const ev = this.engine.runtime.evaluator;
    const track = b.getParent(id)!;
    const all = (this.byHand(track), this.list(track));
    const i = all.indexOf(id);
    const low = i > 0 ? ev.end(all[i - 1]!) : 0;
    const high = i + 1 < all.length ? ev.start(all[i + 1]!) : Infinity;
    const s = Math.max(low, Math.min(start, high - 0.1));
    const e = Math.max(s + 0.1, Math.min(end, high));
    this.edits.startAt(id, s);
    b.setDuration(id, e - s);
  }

  /** Cut one in two, at a place in its text or at a time from its start. Returns the second. */
  split(id: Id, at: { letter?: number; time?: number }): Id {
    const { b } = this;
    const text = b.getString(id, 'text/text');
    const words = b.getTextTimings(id);
    const home = b.getParent(id);
    if (this.follows(home)) {
      const letter = at.letter ?? words.find((w) => w.start >= at.time! - 1e-6)?.from ?? -1;
      this.edits.spoken.split(id, letter);
      const all = this.list(home!);
      return all[all.indexOf(id) + 1]!;
    }
    let time = at.time;
    if (at.letter !== undefined) {
      const w = words.find((x) => x.to > at.letter!);
      const before = [...words].reverse().find((x) => x.to <= at.letter!);
      time =
        w && before
          ? (before.end + w.start) / 2
          : w
            ? undefined
            : (b.getDuration(id) * at.letter) / Math.max(1, text.length);
    }
    if (time === undefined || !(time > 0.02 && time < b.getDuration(id) - 0.02)) {
      throw new EngineError('Put the cursor between two words first');
    }
    const right = b.split(id, time, { selectNewBlock: false });
    this.lay(id);
    this.lay(right);
    return right;
  }

  /** Join one to the caption before it. */
  merge(id: Id): Id {
    const { b } = this;
    const ev = this.engine.runtime.evaluator;
    const track = b.getParent(id)!;
    const all = this.list(track);
    const before = all[all.indexOf(id) - 1];
    if (before === undefined) {
      throw new EngineError('There is no caption before this one');
    }
    if (this.follows(track)) {
      this.edits.spoken.merge(id);
      return before;
    }
    const a = b.getString(before, 'text/text');
    const c = b.getString(id, 'text/text');
    const shift = ev.start(id) - ev.start(before);
    const text = `${a} ${c}`;
    const words = [
      ...b.getTextTimings(before),
      ...b.getTextTimings(id).map((w) => ({
        from: w.from + a.length + 1,
        to: w.to + a.length + 1,
        start: w.start + shift,
        end: w.end + shift,
      })),
    ];
    const end = ev.end(id);
    b.destroy(id);
    b.replaceText(before, text);
    b.setDuration(before, end - ev.start(before));
    b.setTextTimings(before, words);
    this.lay(before);
    return before;
  }

  /** Break a track into longer or shorter captions, keeping every word where it is spoken. */
  regroup(track: Id, rules: CaptionRules): Id[] {
    if (this.follows(track)) {
      this.edits.spoken.setRules(track, rules);
      return this.list(track);
    }
    const words = this.cues(track).flatMap((c) => c.words ?? []);
    const first = this.list(track)[0];
    if (first === undefined || !words.length) {
      throw new EngineError('These captions have no word times');
    }
    const fresh = this.add(group(words, rules), {
      track: undefined,
      style: this.styleOf(track) ?? 'classic',
      name: this.b.getName(track),
    });
    const old = this.list(track);
    for (const id of fresh.clips) {
      this.copyLook(first, id);
    }
    for (const id of fresh.clips) {
      this.b.appendChild(track, id);
    }
    for (const id of old) {
      this.b.destroy(id);
    }
    this.b.destroy(fresh.track);
    for (const id of fresh.clips) {
      this.lay(id);
    }
    return fresh.clips;
  }
}

/** Pulling in the start of a text leaves its words where they are spoken. */
export function carryWords({ store, runtime }: SceneEngine): void {
  const then = store.committed;
  const ev = runtime.evaluator;
  for (const b of store.all()) {
    const old = then.blocks[b.id];
    if (
      b.type !== 'text' ||
      !old ||
      old === b ||
      !(b.props['text/timings'] as TextTiming[] | undefined)?.length ||
      old.props['text/timings'] !== b.props['text/timings'] ||
      old.parent !== b.parent ||
      ev.isAutoTrack(b.parent)
    ) {
      continue;
    }
    const at = (x: typeof b): number => (x.props['playback/timeOffset'] as number | undefined) ?? 0;
    const length = (x: typeof b): number =>
      (x.props['playback/duration'] as number | undefined) ?? ev.duration(b.id);
    const by = at(old) - at(b);
    if (Math.abs(by) < 1e-6 || Math.abs(at(old) + length(old) - at(b) - length(b)) > 1e-4) {
      continue;
    }
    store.setProp(
      b.id,
      'text/timings',
      (b.props['text/timings'] as TextTiming[]).map((w) => ({ ...w, start: w.start + by, end: w.end + by })),
    );
  }
}
