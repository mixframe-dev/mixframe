/**
 * What is said in each file, and captions that follow from it. The words belong to the file and are kept once;
 * where they appear follows from how the timeline uses that file. A linked caption track is therefore never timed
 * by hand: it is worked out again whenever the sound changes.
 */
import type { Edits } from '../edits';
import { EngineError } from '../../core/errors';
import type { SceneEngine } from '../engine';
import type { CaptionRules, Cue } from './captions';
import { spread, type TextTiming, wordsOf } from '../text/rich-text';
import type { DesignBlockId } from '../document/types';

type Id = DesignBlockId;
export interface SpokenWord {
  text: string;
  /** Seconds in the file. */
  start: number;
  end: number;
  speaker?: string;
}
export interface Transcript {
  words: SpokenWord[];
  language?: string;
  /** What wrote it down. */
  model?: string;
}
/** One word of a file. */
export type WordRef = readonly [uri: string, index: number];
/** A word as it is heard on the timeline. */
export interface PlacedWord {
  ref: WordRef;
  text: string;
  start: number;
  end: number;
  clip: Id;
  /** Who or what it comes from: words of different voices are never put in one line. */
  voice: string;
  /** When its clip ends: a caption never outlives its sound. */
  until: number;
}
interface Line {
  refs: WordRef[];
  start: number;
  end: number;
  text: string;
  timings: TextTiming[];
  tokens: number[];
}
interface Settings {
  rules: CaptionRules;
  /** Where someone broke or joined lines, by the word after it. */
  breaks: Record<string, 'split' | 'join'>;
}
const HEARD = 'spoken:';
const FIXES = 'spoken-fixes:';
const LINKED = 'captions/linked';
const WORDS = 'captions/words';
const SAID = 'captions/said';
const LEAVE = 'captions/leave';
export const DEFAULT_RULES: Required<CaptionRules> = { words: Infinity, letters: 42, gap: 0.7, seconds: 6 };
const keyOf = ([uri, i]: WordRef): string => `${uri}#${i}`;
const bare = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const tokens = (s: string): string[] => s.split(/\s+/).filter(Boolean);

/** Hands words out to a number of places: one each, or evenly when there are more words than places. */
const deal = (words: string[], places: number): string[] =>
  Array.from({ length: places }, (_, i) =>
    words.length <= places
      ? (words[i] ?? '')
      : words
          .slice(Math.round((i * words.length) / places), Math.round(((i + 1) * words.length) / places))
          .join(' '),
  );

export class Spoken {
  private readonly read = new Map<string, { json: string; words: Transcript }>();
  /** What a track was last worked out from, to tell a person's change from one that follows from the sound. */
  private readonly seen = new Map<Id, { sound: string; clips: Set<Id> }>();
  private readonly waiting = new Map<string, Transcript | null>();
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {
    // Undo brings back the sound of then, so the captions of then are worked out again.
    engine.store.on('settled', () =>
      queueMicrotask(() => {
        this.seen.clear();
        this.refresh();
      }),
    );
    engine.store.on('history', () => {
      if (this.waiting.size) {
        queueMicrotask(() => this.keep());
      }
    });
  }

  private get b() {
    return this.engine.block;
  }

  private get scene(): Id | null {
    return this.engine.scene.get();
  }

  private meta(id: Id | null, key: string): string | null {
    return id === null ? null : (this.engine.store.get(id).meta[key] ?? null);
  }

  // --- words of files ---
  has(uri: string): boolean {
    return this.waiting.has(uri)
      ? this.waiting.get(uri) !== null
      : this.meta(this.scene, HEARD + uri) !== null;
  }

  /** As they were heard, before anyone corrected them. */
  heard(uri: string): Transcript | null {
    const w = this.waiting.get(uri);
    if (w !== undefined) {
      return w;
    }
    const json = this.meta(this.scene, HEARD + uri);
    if (json === null) {
      return null;
    }
    let r = this.read.get(uri);
    if (r?.json !== json) {
      try {
        const d = JSON.parse(json) as { w: [string, number, number, string?][]; l?: string; m?: string };
        r = {
          json,
          words: {
            words: d.w.map(([text, start, end, speaker]) => ({
              text,
              start,
              end,
              ...(speaker ? { speaker } : {}),
            })),
            ...(d.l ? { language: d.l } : {}),
            ...(d.m ? { model: d.m } : {}),
          },
        };
      } catch {
        return null;
      }
      this.read.set(uri, r);
    }
    return r!.words;
  }

  fixes(uri: string): Record<number, string> {
    const s = this.meta(this.scene, FIXES + uri);
    try {
      return s ? (JSON.parse(s) as Record<number, string>) : {};
    } catch {
      return {};
    }
  }

  /** With corrections, and without words that were taken out. */
  words(uri: string): SpokenWord[] {
    const f = this.fixes(uri);
    return (this.heard(uri)?.words ?? [])
      .map((w, i) => (f[i] === undefined ? w : { ...w, text: f[i]! }))
      .filter((w) => w.text);
  }

  text(uri: string): string {
    return this.words(uri)
      .map((w) => w.text)
      .join(' ');
  }

  /**
   * Keep what was heard in a file. It isn't an edit, so undo doesn't take it back. `null` forgets it, corrections included.
   * While someone is in the middle of an edit it waits until that is done.
   */
  put(uri: string, t: Transcript | null): void {
    this.waiting.set(uri, t);
    this.keep();
  }

  private keep(): void {
    const s = this.scene;
    if (s === null || this.engine.store.dirty || !this.waiting.size) {
      return;
    }
    const meta: Record<string, string> = {};
    const drop: string[] = [];
    for (const [uri, t] of this.waiting) {
      if (t === null) {
        drop.push(HEARD + uri, FIXES + uri);
      } else {
        meta[HEARD + uri] = JSON.stringify({
          w: t.words
            .filter((w) => w.text.trim())
            .map((w) => [
              w.text.trim(),
              Math.round(w.start * 1000) / 1000,
              Math.round(Math.max(w.end, w.start) * 1000) / 1000,
              ...(w.speaker ? [w.speaker] : []),
            ]),
          l: t.language,
          m: t.model,
        });
      }
    }
    this.waiting.clear();
    this.engine.store.absorb({
      blocks: {
        [s]: {
          ...(Object.keys(meta).length ? { maps: { meta } } : {}),
          ...(drop.length ? { drop: { meta: drop } } : {}),
        },
      },
    });
    this.refresh();
  }

  /** Correct words by their place. An empty text takes a word out; null goes back to what was heard. */
  fix(uri: string, changes: Record<number, string | null>): void {
    const s = this.scene;
    if (s === null) {
      return;
    }
    const now = { ...this.fixes(uri) };
    const raw = this.heard(uri)?.words ?? [];
    for (const [k, v] of Object.entries(changes)) {
      const i = Number(k);
      if (!raw[i]) {
        continue;
      }
      if (v === null || v === raw[i]!.text) {
        delete now[i];
      } else {
        now[i] = v;
      }
    }
    if (Object.keys(now).length) {
      this.b.setMetadata(s, FIXES + uri, JSON.stringify(now));
    } else if (this.b.hasMetadata(s, FIXES + uri)) {
      this.b.removeMetadata(s, FIXES + uri);
    }
  }

  /** Files whose words are known. */
  files(): string[] {
    const s = this.scene;
    return s === null
      ? []
      : [
          ...new Set([
            ...Object.keys(this.engine.store.get(s).meta)
              .filter((k) => k.startsWith(HEARD))
              .map((k) => k.slice(HEARD.length)),
            ...this.waiting.keys(),
          ]),
        ].filter((u) => this.has(u));
  }

  /** When a file is replaced by another. */
  carry(from: string, to: string, shift = 0): void {
    const t = this.heard(from);
    const f = this.fixes(from);
    const s = this.scene;
    if (!t || from === to || s === null) {
      return;
    }
    this.waiting.set(
      to,
      shift ? { ...t, words: t.words.map((w) => ({ ...w, start: w.start + shift, end: w.end + shift })) } : t,
    );
    this.waiting.set(from, null);
    this.fix(to, f);
    if (Object.keys(f).length) {
      this.b.setMetadata(s, FIXES + to, JSON.stringify(f));
    }
    for (const track of this.tracks()) {
      for (const c of this.b.getChildren(track)) {
        const refs = this.refs(c);
        if (refs) {
          this.b.setMetadata(c, WORDS, pack(refs.map(([u, i]) => [u === from ? to : u, i])));
        }
      }
    }
    this.keep();
  }

  // --- words on the timeline ---
  /** Leave a clip out of the captions, such as a song. */
  leave(clip: Id, on: boolean): void {
    if (on) {
      this.b.setMetadata(clip, LEAVE, '1');
    } else if (this.b.hasMetadata(clip, LEAVE)) {
      this.b.removeMetadata(clip, LEAVE);
    }
  }

  leaves(clip: Id): boolean {
    return this.b.hasMetadata(clip, LEAVE);
  }

  /** The clips of a sequence that are heard, nested ones included. */
  private sounding(
    root: Id,
  ): { clip: Id; media: Id; uri: string; voice: string; from: number; until: number }[] {
    const ev = this.engine.runtime.evaluator;
    const out: {
      clip: Id;
      media: Id;
      uri: string;
      voice: string;
      from: number;
      until: number;
      alone: boolean;
    }[] = [];
    let solo = false;
    const visit = (
      id: Id,
      voice: string,
      quiet: boolean,
      alone: boolean,
      from: number,
      until: number,
    ): void => {
      const block = ev.block(id);
      const track = block.type === 'track';
      quiet ||=
        ((track || block.type === 'page') && ev.raw<boolean>(id, 'playback/muted') === true) ||
        ev.raw<boolean>(id, 'visible') === false;
      if (track && ev.raw<boolean>(id, 'playback/solo')) {
        solo = alone = true;
      }
      const a = Math.max(from, ev.start(id));
      const z = Math.min(until, ev.end(id));
      if (quiet || block.kind === 'captionTrack') {
        return;
      }
      const media = block.type === 'graphic' || block.type === 'audio' ? this.edits.mediaOf(id) : null;
      if (
        media !== null &&
        !block.meta[LEAVE] &&
        ev.raw<boolean>(media, 'playback/muted') !== true &&
        (block.props['playback/volume'] ?? 1) !== 0 &&
        (ev.raw<number>(media, 'playback/volume') !== 0 ||
          ev.block(media).keyframes['playback/volume']?.length)
      ) {
        const uri = this.edits.markers.uriOf(id);
        if (uri && z > a) {
          out.push({ clip: id, media, uri, voice, from: a, until: z, alone });
        }
      }
      if (track || block.type === 'group' || block.type === 'page') {
        for (const c of block.children) {
          visit(
            c,
            track || block.type === 'page' ? (track ? String(id) : String(c)) : voice,
            quiet,
            alone,
            track || block.type === 'page' ? from : a,
            track || block.type === 'page' ? until : z,
          );
        }
      }
    };
    visit(root, '', false, false, 0, Infinity);
    return solo ? out.filter((x) => x.alone) : out;
  }

  /** Files a sequence plays aloud, whether or not their words are known yet. */
  sources(root: Id | null = this.edits.root()): string[] {
    return root === null ? [] : [...new Set(this.sounding(root).map((x) => x.uri))];
  }

  /** Clips that are heard, but whose words nobody knows yet. */
  unheard(root: Id | null = this.edits.root()): { clip: Id; uri: string; start: number; end: number }[] {
    if (root === null) {
      return [];
    }
    const out: { clip: Id; uri: string; start: number; end: number }[] = [];
    for (const x of this.sounding(root)) {
      if (!this.has(x.uri) && !out.some((o) => o.uri === x.uri && Math.abs(o.start - x.from) < 0.05)) {
        out.push({ clip: x.clip, uri: x.uri, start: x.from, end: x.until });
      }
    }
    return out;
  }

  /** Every word a sequence says, in order. The same words from a picture and its own sound, or from two microphones, count once. */
  placed(root: Id | null = this.edits.root()): PlacedWord[] {
    if (root === null) {
      return [];
    }
    const ev = this.engine.runtime.evaluator;
    const out: PlacedWord[] = [];
    const fixes = new Map<string, Record<number, string>>();
    for (const { clip, media, uri, voice, from, until } of this.sounding(root)) {
      const all = this.heard(uri)?.words;
      if (!all) {
        continue;
      }
      let fixed = fixes.get(uri);
      if (!fixed) {
        fixes.set(uri, (fixed = this.fixes(uri)));
      }
      const map = ev.remap(media);
      const trim = ev.raw<number>(media, 'playback/trimOffset') ?? 0;
      const at = ev.start(clip);
      if (ev.reversed(media)) {
        continue;
      } // Nobody says these words backwards.
      const first = trim + map.at(Math.max(0, from - at));
      const last = trim + map.at(until - at);
      for (let i = below(all, first - 4); i < all.length; i++) {
        const w = all[i]!;
        if (w.start > last) {
          break;
        }
        const text = fixed[i] ?? w.text;
        if (!text) {
          continue;
        }
        const s = at + map.inverse(w.start - trim);
        const e = at + map.inverse(w.end - trim);
        const middle = (s + e) / 2;
        if (!(middle >= from - 1e-6 && middle < until + 1e-6)) {
          continue;
        }
        out.push({
          ref: [uri, i],
          text,
          start: Math.max(from, s),
          end: Math.max(Math.max(from, s) + 0.02, Math.min(until, e)),
          clip,
          until,
          voice: w.speaker ? `${voice}/${w.speaker}` : voice,
        });
      }
    }
    out.sort((a, b) => a.start - b.start || a.clip - b.clip);
    const kept: PlacedWord[] = [];
    for (const w of out) {
      let twice = false;
      for (let k = kept.length - 1; k >= 0 && kept[k]!.start > w.start - 0.25; k--) {
        const o = kept[k]!;
        if (
          o.clip !== w.clip &&
          ((o.ref[0] === w.ref[0] && o.ref[1] === w.ref[1] && Math.abs(o.start - w.start) < 0.1) ||
            (o.voice !== w.voice && bare(o.text) === bare(w.text) && bare(w.text)))
        ) {
          twice = true;
          break;
        }
      }
      if (!twice) {
        kept.push(w);
      }
    }
    return kept;
  }

  private lines(words: PlacedWord[], { rules, breaks }: Settings): Line[] {
    const {
      words: most,
      letters,
      gap,
      seconds,
    } = {
      ...DEFAULT_RULES,
      ...Object.fromEntries(Object.entries(rules).filter(([, v]) => v !== undefined && v !== null)),
    } as Required<CaptionRules>;
    const voices = new Map<string, PlacedWord[]>();
    for (const w of words) {
      voices.set(w.voice, [...(voices.get(w.voice) ?? []), w]);
    }
    const groups: PlacedWord[][] = [];
    for (const list of voices.values()) {
      let now: PlacedWord[] = [];
      let size = 0;
      const close = (): void => {
        if (now.length) {
          groups.push(now);
        }
        now = [];
        size = 0;
      };
      for (const w of list) {
        const last = now[now.length - 1];
        const forced = breaks[keyOf(w.ref)];
        if (
          last &&
          forced !== 'join' &&
          (forced === 'split' ||
            last.ref[0] !== w.ref[0] ||
            w.start - last.end >= gap ||
            now.length >= most ||
            size + 1 + w.text.length > letters ||
            w.end - now[0]!.start > seconds ||
            /[.!?…]["'”’)]*$/.test(last.text))
        ) {
          close();
        }
        now.push(w);
        size += w.text.length + (size ? 1 : 0);
      }
      close();
    }
    groups.sort((a, b) => a[0]!.start - b[0]!.start);
    // Two people talking at once share a caption, one line each.
    const out: { parts: PlacedWord[][]; start: number; end: number }[] = [];
    for (const g of groups) {
      const last = out[out.length - 1];
      const start = g[0]!.start;
      const end = Math.max(...g.map((w) => w.end));
      if (last && start < last.end - 0.15 && last.parts.length < 2) {
        last.parts.push(g);
        last.end = Math.max(last.end, end);
      } else {
        out.push({ parts: [g], start: last ? Math.max(start, Math.min(last.end, end - 0.1)) : start, end });
      }
    }
    return out.map((l, n) => {
      const next = out[n + 1]?.start ?? Infinity;
      const until = Math.max(...l.parts.flat().map((w) => w.until));
      const end = Math.max(
        l.start + 0.1,
        Math.min(next, until, Math.max(l.end + (next - l.end < 0.5 ? next - l.end : 0.3), l.start + 0.8)),
      );
      let text = '';
      const refs: WordRef[] = [];
      const timings: TextTiming[] = [];
      const count: number[] = [];
      for (const [i, part] of l.parts.entries()) {
        if (l.parts.length > 1) {
          text += `${i ? '\n' : ''}– `;
        }
        for (const [k, w] of part.entries()) {
          if (k) {
            text += ' ';
          }
          const at = text.length;
          const own = wordsOf(w.text);
          text += w.text;
          refs.push(w.ref);
          count.push(own.length);
          timings.push(
            ...spread(
              own.map((o) => ({ from: at + o.from, to: at + o.to })),
              Math.max(0, w.start - l.start),
              Math.max(0.02, Math.min(end, w.end) - l.start),
            ),
          );
        }
      }
      return { refs, start: l.start, end, text, timings, tokens: count };
    });
  }

  /** Captions for a sequence, straight from its sound: for a subtitle file, or for anything else that wants them. No track is needed. */
  cues(o: { root?: Id | null; rules?: CaptionRules } = {}): Cue[] {
    const root = o.root === undefined ? this.edits.root() : o.root;
    const track = root === null ? null : this.track(root);
    const set = track === null ? { rules: {}, breaks: {} } : this.settings(track);
    return this.lines(this.placed(root), { rules: o.rules ?? set.rules, breaks: set.breaks }).map((l) => ({
      start: l.start,
      end: l.end,
      text: l.text,
      words: l.timings.map((t) => ({
        text: l.text.slice(t.from, t.to),
        start: l.start + t.start,
        end: l.start + t.end,
      })),
    }));
  }

  // --- the linked track ---
  /** Every linked caption track, one for each sequence that has one. */
  tracks(): Id[] {
    return this.engine.store
      .all()
      .filter((x) => x.type === 'track' && x.meta[LINKED] !== undefined)
      .map((x) => x.id);
  }

  isLinked(track: Id | null): boolean {
    return (
      track !== null &&
      this.engine.store.has(track) &&
      this.engine.store.get(track).meta[LINKED] !== undefined
    );
  }

  track(root: Id | null = this.edits.root()): Id | null {
    return root === null ? null : (this.b.getChildren(root).find((c) => this.isLinked(c)) ?? null);
  }

  settings(track: Id): Settings {
    try {
      return {
        rules: {},
        breaks: {},
        ...(JSON.parse(this.meta(track, LINKED) ?? '{}') as Partial<Settings>),
      };
    } catch {
      return { rules: {}, breaks: {} };
    }
  }

  private set(track: Id, change: Partial<Settings>): void {
    this.b.setMetadata(track, LINKED, JSON.stringify({ ...this.settings(track), ...change }));
  }

  /** Whether a sequence shows captions of its sound. */
  shown(root: Id | null = this.edits.root()): boolean {
    const t = this.track(root);
    return t !== null && this.b.isVisible(t);
  }

  /** Turn them on or off for a sequence. Off keeps their look for next time. */
  show(on: boolean, o: { style?: string; rules?: CaptionRules } = {}): Id | null {
    const root = this.edits.root();
    if (root === null) {
      throw new EngineError('There is no sequence open');
    }
    let t = this.track(root);
    if (t === null) {
      if (!on) {
        return null;
      }
      t = this.edits.newTrack();
      this.b.setKind(t, 'captionTrack');
      this.b.setName(t, 'Captions');
      this.b.setBool(t, 'alwaysOnTop', true);
      this.b.setMetadata(t, LINKED, '{}');
      this.b.setMetadata(t, 'captions/style', o.style ?? 'classic');
    }
    if (o.rules) {
      this.set(t, { rules: o.rules });
    }
    this.b.setVisible(t, on);
    this.sync(t);
    if (o.style && this.edits.captions.styleOf(t) !== o.style) {
      this.edits.captions.style(o.style, t);
    }
    return t;
  }

  /** How long lines may get. Lines someone broke or joined by hand go back to being automatic. */
  setRules(track: Id, rules: CaptionRules): void {
    this.set(track, {
      rules: Object.fromEntries(Object.entries(rules).filter(([, v]) => Number.isFinite(v))),
      breaks: {},
    });
    this.sync(track);
  }

  /** An ordinary caption track from now on: nothing moves it any more, and it can be timed by hand. */
  unlink(track: Id): void {
    this.b.removeMetadata(track, LINKED);
    this.b.setBool(track, 'alwaysOnTop', false);
    for (const c of this.b.getChildren(track)) {
      for (const k of [WORDS, SAID]) {
        if (this.b.hasMetadata(c, k)) {
          this.b.removeMetadata(c, k);
        }
      }
    }
    this.seen.delete(track);
  }

  refs(caption: Id): WordRef[] | null {
    const s = this.meta(caption, WORDS);
    return s === null ? null : unpack(s);
  }

  /** Take out what a caption says. The sound stays. */
  remove(caption: Id): void {
    const refs = this.refs(caption);
    if (!refs) {
      return;
    }
    this.edit(refs.map((r) => [r, '']));
    const t = this.b.getParent(caption);
    if (t !== null) {
      this.sync(t);
    }
  }

  private edit(list: (readonly [WordRef, string])[]): void {
    const by = new Map<string, Record<number, string>>();
    for (const [[uri, i], v] of list) {
      by.set(uri, { ...by.get(uri), [i]: v });
    }
    for (const [uri, c] of by) {
      this.fix(uri, c);
    }
  }

  /** Start a new caption at a word. */
  split(caption: Id, letter: number): void {
    const refs = this.refs(caption);
    const t = this.b.getParent(caption);
    if (!refs || t === null) {
      return;
    }
    const text = this.b.getString(caption, 'text/text');
    const own: { word: string; n: number; at: number }[] = [];
    let from = 0;
    for (const [n, r] of refs.entries()) {
      for (const word of tokens(this.textOf(r))) {
        const k = text.indexOf(word, from);
        if (k < 0) {
          continue;
        }
        own.push({ word, n, at: k });
        from = k + word.length;
      }
    }
    const cut = own.findIndex((x) => x.at >= letter - 0.5);
    if (cut <= 0) {
      throw new EngineError('Put the cursor between two words first');
    }
    let at = own[cut]!.n;
    // A correction can say more words than were heard. Then the cut may fall inside one of those, and both sides need heard words of their own to get their times from.
    if (own[cut - 1]!.n === at) {
      if (refs.length < 2) {
        throw new EngineError('Only one word was heard here, so there is no time to cut at');
      }
      const k = Math.max(1, Math.min(refs.length - 1, Math.round((cut / own.length) * refs.length)));
      const share = (part: WordRef[], words: string[]): (readonly [WordRef, string])[] =>
        deal(words, part.length).map((w, i) => [part[i]!, w]);
      this.edit([
        ...share(
          refs.slice(0, k),
          own.slice(0, cut).map((x) => x.word),
        ),
        ...share(
          refs.slice(k),
          own.slice(cut).map((x) => x.word),
        ),
      ]);
      at = refs.findIndex((r, i) => i >= k && this.textOf(r) !== '');
    }
    this.pin(caption);
    this.set(t, { breaks: { ...this.settings(t).breaks, [keyOf(refs[at]!)]: 'split' } });
    this.sync(t);
  }

  /** What someone changed by hand stays one caption, however long, and doesn't push words into the next one. */
  private pin(caption: Id): void {
    const refs = this.refs(caption);
    const t = this.b.getParent(caption);
    if (!refs?.length || t === null || this.b.getString(caption, 'text/text').startsWith('– ')) {
      return;
    }
    const all = this.edits.captions.list(t);
    const next = all[all.indexOf(caption) + 1];
    const after = next === undefined ? undefined : this.refs(next)?.[0];
    const had = this.settings(t).breaks;
    const breaks = { ...had };
    refs.forEach((x, i) => {
      breaks[keyOf(x)] = i ? 'join' : 'split';
    });
    if (after) {
      breaks[keyOf(after)] = 'split';
    }
    if (JSON.stringify(breaks) !== JSON.stringify(had)) {
      this.set(t, { breaks });
    }
  }

  /** Continue the caption before this one. */
  merge(caption: Id): void {
    const refs = this.refs(caption);
    const t = this.b.getParent(caption);
    if (!refs?.length || t === null) {
      return;
    }
    this.pin(caption);
    this.set(t, { breaks: { ...this.settings(t).breaks, [keyOf(refs[0]!)]: 'join' } });
    this.sync(t);
  }

  /** A word as it stands now, corrected. */
  private textOf([uri, i]: WordRef): string {
    return this.fixes(uri)[i] ?? this.heard(uri)?.words[i]?.text ?? '';
  }

  /** Someone typed in a caption: find which words that changes. */
  private learn(caption: Id): void {
    const refs = this.refs(caption);
    const said = this.meta(caption, SAID);
    if (!refs?.length || said === null) {
      return;
    }
    const text = this.b.getString(caption, 'text/text');
    if (text === said) {
      return;
    }
    const old = refs.flatMap((r, n) => tokens(this.textOf(r)).map((t) => ({ t, n })));
    const now = tokens(text).filter((t) => t !== '–');
    const changes: [WordRef, string][] = [];
    let head = 0;
    let tail = 0;
    while (head < Math.min(old.length, now.length) && old[head]!.t === now[head]) {
      head++;
    }
    while (
      tail < Math.min(old.length, now.length) - head &&
      old[old.length - 1 - tail]!.t === now[now.length - 1 - tail]
    ) {
      tail++;
    }
    // A changed part of a correction means the whole of it.
    while (head > 0 && head < old.length && old[head - 1]!.n === old[head]!.n) {
      head--;
    }
    while (tail > 0 && tail < old.length && old[old.length - tail]!.n === old[old.length - tail - 1]!.n) {
      tail--;
    }
    const fresh = now.slice(head, now.length - tail);
    const lost = [...new Set(old.slice(head, old.length - tail).map((x) => x.n))];
    if (lost.length) {
      const parts = deal(fresh, lost.length);
      lost.forEach((n, i) => changes.push([refs[n]!, parts[i]!]));
    } else if (fresh.length) {
      const n = old[Math.max(0, head - 1)]?.n ?? 0;
      const own = old.filter((x) => x.n === n).map((x) => x.t);
      changes.push([refs[n]!, (head ? [...own, ...fresh] : [...fresh, ...own]).join(' ')]);
    }
    this.edit(changes);
    this.pin(caption);
  }

  /** Bring a track in line with the sound. Captions that say the same keep their own look. */
  sync(track: Id): void {
    const { b } = this;
    const root = b.getParent(track);
    if (root === null) {
      return;
    }
    const before = this.seen.get(track);
    const base = this.engine.store.committed.blocks;
    const sound = JSON.stringify(
      this.sounding(root).map((x) => [
        x.clip,
        x.from,
        x.until,
        this.engine.runtime.evaluator.raw(x.media, 'playback/trimOffset'),
        this.engine.runtime.evaluator.raw(x.media, 'playback/speed'),
      ]),
    );
    let now = b.getChildren(track).filter((c) => this.refs(c));
    for (const c of now) {
      this.learn(c);
    }
    const set = this.settings(track);
    // Captions someone deleted, as opposed to those that went with their sound.
    if (before?.sound === sound) {
      for (const id of before.clips) {
        if (!this.engine.store.has(id) && base[id]?.meta[WORDS]) {
          this.edit(unpack(base[id]!.meta[WORDS]!).map((r) => [r, '']));
        }
      }
    }
    const lines = this.lines(this.placed(root), set);
    const spare = new Map<string, Id[]>();
    const ev = this.engine.runtime.evaluator;
    const clips: Id[] = [];
    const K = this.edits.captions;
    for (const c of now) {
      const k = keyOf(this.refs(c)![0]!);
      spare.set(k, [...(spare.get(k) ?? []), c]);
    }
    now = [...now];
    const pattern = now[0] ?? null;
    const taken = new Set<Id>();
    const fresh: { id: Id; line: Line }[] = [];
    const plan = lines.map((line) => {
      const own = spare.get(keyOf(line.refs[0]!)) ?? [];
      const id =
        own
          .filter((c) => !taken.has(c))
          .sort((x, y) => Math.abs(ev.start(x) - line.start) - Math.abs(ev.start(y) - line.start))[0] ?? null;
      if (id !== null) {
        taken.add(id);
      }
      return { line, id };
    });
    for (const { line, id: had } of plan) {
      const words = pack(line.refs);
      const length = line.end - line.start;
      let id = had;
      if (id === null) {
        id = K.spoken({ start: line.start, end: line.end, text: line.text }, track, pattern);
        fresh.push({ id, line });
      }
      const said = b.getString(id, 'text/text') !== line.text;
      if (said) {
        b.replaceText(id, line.text);
      }
      if (Math.abs(b.getTimeOffset(id) - line.start) > 1e-5) {
        b.setTimeOffset(id, line.start);
      }
      if (Math.abs(b.getDuration(id) - length) > 1e-5) {
        b.setDuration(id, length);
      }
      if (JSON.stringify(b.getTextTimings(id)) !== JSON.stringify(line.timings)) {
        b.setTextTimings(id, line.timings);
      }
      if (this.meta(id, WORDS) !== words) {
        b.setMetadata(id, WORDS, words);
      }
      if (this.meta(id, SAID) !== line.text) {
        b.setMetadata(id, SAID, line.text);
      }
      if (said || had === null) {
        K.lay(id);
      }
      clips.push(id);
    }
    for (const c of now) {
      if (!taken.has(c)) {
        b.destroy(c);
      }
    }
    this.seen.set(track, { sound, clips: new Set(clips) });
  }

  /** Before edits become a step. @internal */
  follow(): void {
    for (const t of this.tracks()) {
      this.sync(t);
    }
  }

  /** Work the captions out again without that being an edit: words arrived, or a step was undone. */
  refresh(): void {
    const { store } = this.engine;
    if (store.dirty || (store as unknown as { held: number }).held) {
      return;
    }
    for (const t of this.tracks()) {
      this.sync(t);
      if (store.dirty) {
        store.fold(t);
      }
    }
  }
}
/** The first word that ends after a time. */
function below(words: readonly SpokenWord[], time: number): number {
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid]!.start < time) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}
/** Files named once, words as numbers. */
function pack(refs: readonly WordRef[]): string {
  const files = [...new Set(refs.map((r) => r[0]))];
  return JSON.stringify([files, refs.flatMap((r) => [files.indexOf(r[0]), r[1]])]);
}
function unpack(s: string): WordRef[] {
  try {
    const [files, list] = JSON.parse(s) as [string[], number[]];
    const out: WordRef[] = [];
    for (let i = 0; i < list.length; i += 2) {
      out.push([files[list[i]!]!, list[i + 1]!]);
    }
    return out;
  } catch {
    return [];
  }
}
