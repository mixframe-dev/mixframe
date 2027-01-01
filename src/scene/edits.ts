/** Edits the interface makes that span several API calls: keyframe-aware setters, trims, transitions. */
import { amountOf, type DuckMode, duckModeOf } from './sound/ducking';
import type { SceneEngine } from './engine';
import { propertiesOf } from './document/schema';
import { EngineError } from '../core/errors';
import { applyEasing } from './document/easing';
import { invert, type Remap, remapOf, transformPoint } from './document/evaluator';
import { CORNERS, onto, PLACES, type Quad } from './canvas/perspective';
import { type Attribute, ATTRIBUTES, putAttributes } from './timeline/attributes';
import { Cuts, renewTies } from './timeline/cuts';
import { Sequences } from './timeline/sequences';
import { Bins } from './media/bins';
import { ProjectColors } from './media/clip-colors';
import { Guides } from './canvas/guides';
import { Shaders } from './effects/shaders';
import { Captions } from './captions/captions';
import { Spoken } from './captions/spoken-words';
import { Figures } from './shapes/svg';
import { Markers } from './timeline/markers';
import { Templates } from './templates/templates';
import { Masks } from './masks/masking';
import { Interchange } from './interchange';
import { definitionOf } from './document/schema';
import type {
  Block,
  DesignBlockId,
  Keyframe,
  KeyframeEasing,
  KeyframeValue,
  PropertyValue,
} from './document/types';

type Id = DesignBlockId;
export const EPS = 1 / 240;

/** Keyframe rows keep their places, whatever was changed last. */
const LANES = ['position/x', 'position/y', 'transform/scale/x', 'transform/scale/y', 'rotation', 'opacity'];
const lane = (p: string): number => LANES.indexOf(p) + 1 || 99;
export class Edits {
  /** Ripple, roll, slip, slide and the rest of the cutting tools. */
  readonly cuts: Cuts;
  /** Timelines from and for other editors, and the files a project uses. */
  readonly interchange: Interchange;
  /** The project's timelines. */
  readonly sequences: Sequences;
  /** Bins for media and sequences. */
  readonly bins: Bins;
  /** The colors this project gives its clips. */
  readonly colors: ProjectColors;
  /** Effects and transitions written for this project. */
  readonly shaders: Shaders;
  /** Lines to line things up with, in each viewer. */
  readonly guides: Guides;
  /** Markers on the sequence and on footage. */
  readonly markers: Markers;
  /** Caption tracks: cues, looks, word times, files. */
  readonly captions: Captions;
  /** What is said in each file, and captions that follow the sound. */
  readonly spoken: Spoken;
  /** Shapes joined and cut, points, SVG files taken apart, text along a line. */
  readonly figures: Figures;
  /** Templates: what stays open, and filling it in. */
  readonly templates: Templates;
  /** Masks: making, tracking and rendering them. */
  readonly masks: Masks;
  constructor(private readonly engine: SceneEngine) {
    engine.edits = this;
    this.colors = new ProjectColors(engine);
    this.shaders = new Shaders(engine);
    this.guides = new Guides(engine);
    this.cuts = new Cuts(engine, this);
    this.sequences = new Sequences(engine, this);
    this.masks = new Masks(engine, this);
    this.markers = new Markers(engine, this);
    this.captions = new Captions(engine, this);
    this.spoken = new Spoken(engine, this);
    this.figures = new Figures(engine, this);
    this.templates = new Templates(engine, this);
    engine.edits = this;
    this.bins = new Bins(engine, this);
    this.interchange = new Interchange(engine, this);
    // Picking something outside the nested sequence that is open steps back out to it.
    engine.store.on('selection', () => {
      const o = this.opened;
      if (o === null) {
        return;
      }
      const inside = (id: Id): boolean => {
        for (let at: Id | null = id; at !== null && this.b.isValid(at); at = this.b.getParent(at)) {
          if (at === o) {
            return id !== o;
          }
        }
        return false;
      };
      if (this.b.findAllSelected().some((id) => !inside(id))) {
        this.opened = null;
        engine.store.emit('state');
      }
    });
  }

  private get b() {
    return this.engine.block;
  }

  private get ev() {
    return this.engine.runtime.evaluator;
  }

  page(): Id | null {
    return this.engine.scene.getCurrentPage();
  }

  private opened: Id | null = null;
  /** The nested sequence being edited, or the page. New tracks and clips go here. */
  root(): Id | null {
    const o = this.opened;
    if (o !== null && (!this.b.isValid(o) || this.ev.page(o) !== this.page())) {
      this.opened = null;
    }
    return this.opened ?? this.page();
  }

  /** Step into a nested sequence, or back out with null. */
  enter(id: Id | null): void {
    if (id !== null && !this.isNest(id)) {
      throw new EngineError('This clip is not a nested sequence');
    }
    this.opened = id;
    this.engine.store.select([]);
    this.engine.store.emit('state');
  }

  isNest(id: Id): boolean {
    return (
      this.b.getType(id).endsWith('/group') &&
      this.b.getChildren(id).some((c) => this.b.getType(c).endsWith('/track'))
    );
  }

  /** Put a clip at a time on the page's clock, wherever it is nested. */
  startAt(id: Id, time: number): void {
    const p = this.b.getParent(id);
    const trim =
      p !== null && this.b.getType(p).endsWith('/group') ? this.b.getDouble(p, 'group/trimOffset') : 0;
    const base = p === null || this.b.getType(p).endsWith('/page') ? 0 : this.ev.start(p) - trim;
    this.b.setTimeOffset(id, Math.max(0, time - base));
  }

  now(): number {
    const p = this.page();
    return p === null ? 0 : this.b.getPlaybackTime(p);
  }

  /** The on-canvas block an attached fill, shape, effect… belongs to. */
  owner(id: Id): Id {
    const { store } = this.engine;
    if (!store.has(id) || !store.get(id).type.includes('/')) {
      return id;
    }
    return store.ownerOf(id) ?? id;
  }

  local(id: Id): number {
    const o = this.owner(id);
    return Math.min(Math.max(0, this.now() - this.ev.start(o)), this.ev.duration(o));
  }

  animatable(id: Id, property: string): boolean {
    return !!definitionOf(this.b.getType(id).slice(13), property)?.animatable;
  }

  animated(id: Id, property: string): boolean {
    return this.b.getTimedKeyframes(id, property).length > 0;
  }

  get<T extends PropertyValue>(id: Id, property: string): T {
    return this.ev.at<T>(id, property, this.local(id));
  }

  private value(id: Id, property: string, v: PropertyValue): KeyframeValue {
    const type = this.b.getPropertyType(property);
    return type === 'Color'
      ? { type: 'Color', value: v as never }
      : typeof v === 'number'
        ? { type: 'Float', value: v }
        : { type: 'Discrete', value: v as never };
  }

  /** Set a value the way an editor expects: animated properties get a keyframe at the playhead. */
  set(id: Id, property: string, v: PropertyValue): void {
    if (this.animated(id, property)) {
      this.key(id, property, v);
    } else {
      this.engine.asset.setAny(id, property, v);
    }
  }

  key(id: Id, property: string, v: PropertyValue = this.get(id, property)): void {
    const time = this.local(id);
    const keys = this.b.getTimedKeyframes(id, property);
    const at = keys.findIndex((k) => Math.abs(k.time - time) < EPS);
    const value = this.value(id, property, v);
    if (at >= 0) {
      keys[at] = { ...keys[at]!, value };
    } else {
      keys.push({ time, value, easing: { type: 'Preset', preset: 'EaseInOut' } });
    }
    this.b.setTimedKeyframes(
      id,
      property,
      keys.sort((a, b) => a.time - b.time),
    );
    if (property === 'playback/speed') {
      this.refit(this.owner(id));
    }
  }

  keyAtPlayhead(id: Id, property: string): boolean {
    const t = this.local(id);
    return this.b.getTimedKeyframes(id, property).some((k) => Math.abs(k.time - t) < EPS);
  }

  toggleKey(id: Id, property: string): void {
    if (!this.keyAtPlayhead(id, property)) {
      return this.key(id, property);
    }
    const t = this.local(id);
    const v = this.get(id, property);
    const rest = this.b.getTimedKeyframes(id, property).filter((k) => Math.abs(k.time - t) >= EPS);
    if (rest.length) {
      this.b.setTimedKeyframes(id, property, rest);
    } else {
      this.b.removeKeyframes(id, property);
      this.engine.asset.setAny(id, property, v);
    }
  }

  /** A block and everything attached to it, in the order shown in the timeline. */
  parts(id: Id): Id[] {
    const b = this.engine.store.get(id);
    return [id, b.fill, b.strokeFill ?? null, b.shape, b.blur, ...b.effects, ...b.modifiers].filter(
      (x): x is Id => x !== null,
    );
  }

  lanes(id: Id): { id: Id; property: string }[] {
    return this.parts(id).flatMap((part) =>
      this.b
        .getAnimatedProperties(part)
        .filter((p) => this.animated(part, p))
        .sort((a, b) => lane(a) - lane(b) || a.localeCompare(b))
        .map((property) => ({ id: part, property })),
    );
  }

  setEasing(id: Id, property: string, index: number, easing: KeyframeEasing): void {
    const keys = this.b.getTimedKeyframes(id, property);
    if (keys[index]) {
      keys[index] = { ...keys[index]!, easing };
      this.b.setTimedKeyframes(id, property, keys);
    }
  }

  progress(easing: KeyframeEasing | undefined, t: number): number {
    return applyEasing(easing, t);
  }

  mediaOf(id: Id): Id | null {
    return this.ev.media(id);
  }

  capture(id: Id): Trim {
    const media = this.mediaOf(id);
    return {
      id,
      media,
      inner: this.b.getType(id).endsWith('/group') ? this.b.getDouble(id, 'group/trimOffset') : null,
      offset: this.b.getTimeOffset(id),
      duration: this.b.getDuration(id),
      auto: this.ev.isAutoTrack(this.b.getParent(id)),
      trim: media === null ? 0 : this.b.getTrimOffset(media),
      map: remapOf(
        media === null ? undefined : this.engine.store.get(media).keyframes['playback/speed'],
        media === null ? 1 : this.b.getPlaybackSpeed(media),
      ),
      total: media === null ? Infinity : this.b.getAVResourceTotalDuration(media),
      looping: media !== null && this.b.isLooping(media),
      keys: this.parts(id)
        .flatMap((part) =>
          this.b
            .getAnimatedProperties(part)
            .map((property) => ({ part, property, keys: this.b.getTimedKeyframes(part, property) })),
        )
        .filter((k) => k.keys.length > 0),
    };
  }

  /** How far each edge can go, in seconds from where it is. */
  headRange(t: Trim, stay = false): [number, number] {
    return [
      Math.max(
        t.auto || stay ? -Infinity : -t.offset,
        t.media === null || t.looping ? -Infinity : t.map.inverse(-t.trim),
      ),
      t.duration - 0.05,
    ];
  }

  tailRange(t: Trim): [number, number] {
    return [
      0.05 - t.duration,
      t.media === null || t.looping ? Infinity : Math.max(0, t.map.inverse(t.total - t.trim) - t.duration),
    ];
  }

  /** Move the left edge by `delta` seconds from where the drag began. With `stay`, the clip keeps its place and only its content moves. */
  trimStart(t: Trim, delta: number, stay = false): number {
    const [low, high] = this.headRange(t, stay);
    delta = Math.min(high, Math.max(low, delta));
    if (!t.auto) {
      this.b.setTimeOffset(t.id, stay ? t.offset : t.offset + delta);
    }
    if (t.media !== null && !t.looping) {
      this.b.setTrimOffset(t.media, Math.max(0, t.trim + t.map.at(delta)));
      this.b.setTrimLength(t.media, t.map.at(t.duration) - t.map.at(delta));
    }
    this.b.setDuration(t.id, t.duration - delta);
    if (t.inner !== null) {
      this.b.setDouble(t.id, 'group/trimOffset', t.inner + delta);
    }
    for (const { part, property, keys } of t.keys) {
      this.b.setTimedKeyframes(
        part,
        property,
        keys.map((k) => ({ ...k, time: k.time - delta })),
      );
    }
    return delta;
  }

  trimEnd(t: Trim, delta: number): number {
    const [low, high] = this.tailRange(t);
    delta = Math.min(high, Math.max(low, delta));
    if (t.media !== null && !t.looping) {
      this.b.setTrimLength(t.media, t.map.at(t.duration + delta));
    }
    this.b.setDuration(t.id, t.duration + delta);
    return delta;
  }

  /** The span a clip can fill before it runs into its neighbors. A transition is where two clips may overlap, as far as it lasts. */
  room(id: Id): { from: number; to: number } {
    const track = this.b.getParent(id);
    const start = this.ev.start(id);
    if (track === null || !this.b.getType(track).endsWith('/track') || this.ev.isAutoTrack(track)) {
      return { from: -Infinity, to: Infinity };
    }
    const list = this.b
      .getChildren(track)
      .filter((c) => c !== id)
      .sort((a, b) => this.ev.start(a) - this.ev.start(b));
    const prev = list.filter((c) => this.ev.start(c) <= start).pop();
    const next = list.find((c) => this.ev.start(c) > start);
    const over = (c: Id): number => (this.b.getTransition(c) === null ? 0 : this.ev.transitionDuration(c));
    return {
      from: prev === undefined ? -Infinity : this.ev.end(prev) - over(prev),
      to: next === undefined ? Infinity : this.ev.start(next) + over(id),
    };
  }

  /** Longest a clip can last where it is. */
  private limit(id: Id, length: number): number {
    return Math.max(0.05, Math.min(length, this.room(id).to - this.ev.start(id)));
  }

  setSpeed(id: Id, speed: number): void {
    const media = this.mediaOf(id);
    if (media === null) {
      return;
    }
    const source = this.ev.remap(media).at(this.b.getDuration(id));
    if (this.animated(media, 'playback/speed')) {
      this.b.removeKeyframes(media, 'playback/speed');
    }
    if (
      this.engine.editor.getSetting<boolean>('timeline/keepPitch') &&
      this.b.getPlaybackSpeed(media) === 1 &&
      speed !== 1
    ) {
      this.b.setKeepPitch(media, true);
    }
    this.engine.asset.setAny(media, 'playback/speed', speed);
    // Slower footage takes longer. Where the next clip is in the way, less of it is shown.
    const length = this.limit(id, source / speed);
    this.b.setTrimLength(media, Math.min(source, length * speed));
    this.b.setDuration(id, length);
  }

  /** Speed the way a dialog asks for it. With `ripple`, what comes after makes room or closes up. */
  retime(id: Id, o: { speed?: number; reverse?: boolean; keepPitch?: boolean; ripple?: boolean }): void {
    const media = this.mediaOf(id);
    if (media === null) {
      throw new EngineError('Only video and sound have a speed');
    }
    if (o.speed !== undefined) {
      if (!(o.speed > 0)) {
        throw new EngineError('Speed is above zero');
      }
      const all = this.cuts.linked(id).filter((c) => this.mediaOf(c) !== null);
      const source = this.ev.remap(media).at(this.b.getDuration(id));
      const was = this.b.getDuration(id);
      const want = source / o.speed;
      if (o.ripple && want > was + 1e-4) {
        this.cuts.shiftAfter(all, want - was);
      }
      for (const c of all) {
        this.setSpeed(c, o.speed);
      }
      if (o.ripple && want < was - 1e-4) {
        this.cuts.shiftAfter(all, want - was, was);
      }
    }
    for (const c of this.cuts.linked(id)) {
      const m = this.mediaOf(c);
      if (m === null) {
        continue;
      }
      if (o.keepPitch !== undefined) {
        this.b.setKeepPitch(m, o.keepPitch);
      }
      if (o.reverse !== undefined) {
        this.b.setReversed(m, o.reverse);
      }
    }
  }

  /** Play a clip backwards, or forwards again, with what is linked to it. */
  reverse(id: Id, on?: boolean): void {
    const media = this.mediaOf(id);
    if (media === null) {
      throw new EngineError('Only video and sound can play backwards');
    }
    const next = on ?? !this.b.isReversed(media);
    for (const c of this.cuts.linked(id)) {
      const m = this.mediaOf(c);
      if (m !== null) {
        this.b.setReversed(m, next);
      }
    }
  }

  /** After its speed keyframes change: end the clip where its footage ends. */
  refit(id: Id): void {
    const media = this.mediaOf(id);
    if (media === null || this.b.isLooping(media)) {
      return;
    }
    const map = this.ev.remap(media);
    const room = this.b.getAVResourceTotalDuration(media) - this.b.getTrimOffset(media);
    const length = this.limit(id, Math.min(this.b.getDuration(id), map.inverse(room)));
    this.b.setDuration(id, length);
    this.b.setTrimLength(media, Math.min(room, map.at(length)));
  }

  /** The clip that follows on the same track, if the two touch or overlap. */
  next(id: Id): Id | null {
    const track = this.b.getParent(id);
    if (track === null || !this.b.getType(track).endsWith('/track')) {
      return null;
    }
    const later = this.ev.layout(track).next.get(id);
    return later !== undefined && this.ev.start(later) <= this.ev.end(id) + 0.05 ? later : null;
  }

  /** Transitions play while two clips overlap, so make the overlap out of spare footage, or by closing up. */
  transition(id: Id, type: string | null): void {
    const previous = this.b.getTransition(id);
    const next = this.next(id);
    const auto = this.ev.isAutoTrack(this.b.getParent(id));
    if (type === null) {
      if (previous === null) {
        return;
      }
      this.b.removeTransition(id);
      if (!auto && next !== null) {
        this.trimEnd(this.capture(id), this.ev.start(next) - this.ev.end(id));
      }
      return;
    }
    if (next === null) {
      return;
    }
    const t = this.b.createTransition(type, true);
    if (previous !== null) {
      this.b.setDuration(t, this.b.getDuration(previous));
    }
    this.b.setTransition(id, t);
    const length = Math.min(
      this.b.getDuration(t),
      this.ev.duration(id) / 2,
      this.ev.duration(next) / 2,
      this.mixable(id, next),
    );
    if (length < this.b.getDuration(t)) {
      this.b.setDuration(t, length);
    }
    if (!auto) {
      this.overlap(id, next, length);
    }
  }

  /** The clip that touches this one's start, on the same track. */
  previous(id: Id): Id | null {
    const track = this.b.getParent(id);
    return track === null || !this.b.getType(track).endsWith('/track')
      ? null
      : (this.ev.layout(track).previous.get(id) ?? null);
  }

  readonly isSound = (id: Id): boolean => this.b.getType(id).endsWith('/audio');
  /** Lengths of the start and end of one clip: its own transitions, or the fades of a sound. */
  edges(id: Id): { head: number; tail: number } {
    return this.isSound(id)
      ? {
          head: this.b.getDouble(id, 'playback/fadeIn/duration'),
          tail: this.b.getDouble(id, 'playback/fadeOut/duration'),
        }
      : this.ev.edges(id);
  }

  /** Put a transition on one end of a clip by itself, or take it away with null. On sound it is a fade. */
  edge(id: Id, side: 'head' | 'tail', type: string | null, seconds?: number): void {
    const longest = this.ev.duration(id) - this.edges(id)[side === 'head' ? 'tail' : 'head'];
    const usual = Math.min(1, longest);
    if (this.isSound(id)) {
      this.b.setDouble(
        id,
        `playback/fade${side === 'head' ? 'In' : 'Out'}/duration`,
        type === null ? 0 : Math.max(0.05, Math.min(seconds ?? usual, longest)),
      );
      return;
    }
    const old = this.b.getEdgeTransition(id, side);
    if (type === null) {
      this.b.setEdgeTransition(id, side, null);
      return;
    }
    const t = this.b.createTransition(type, true);
    this.b.setDuration(
      t,
      Math.max(0.05, Math.min(seconds ?? (old !== null ? this.b.getDuration(old) : usual), longest)),
    );
    this.b.setEdgeTransition(id, side, t);
  }

  setEdgeDuration(id: Id, side: 'head' | 'tail', seconds: number): void {
    const all = this.edges(id);
    const t = Math.max(
      0.05,
      Math.min(seconds, this.ev.duration(id) - all[side === 'head' ? 'tail' : 'head']),
    );
    if (this.isSound(id)) {
      this.edge(id, side, 'fade', t);
    } else {
      const x = this.b.getEdgeTransition(id, side);
      if (x !== null) {
        this.b.setDuration(x, t);
      }
    }
  }

  /** Drop a transition on an end of a clip: shared with the clip that touches it there, else on this clip alone. */
  place(id: Id, side: 'head' | 'tail', type: string): void {
    const from = side === 'tail' ? (this.next(id) === null ? null : id) : this.previous(id);
    const to = from === null ? null : this.next(from);
    if (
      from !== null &&
      to !== null &&
      !this.isSound(id) &&
      this.b.supportsTransition(from) &&
      this.b.supportsTransition(to)
    ) {
      this.transition(from, type);
      if (this.b.getTransition(from) !== null) {
        this.b.setEdgeTransition(from, 'tail', null);
        this.b.setEdgeTransition(to, 'head', null);
        return;
      }
    }
    this.edge(id, side, type);
  }

  /** The most a transition can take: some of both clips always plays by itself, also between two transitions. */
  private mixable(id: Id, next: Id): number {
    const list = this.b.getChildren(this.b.getParent(id)!).filter((c) => c !== id && c !== next);
    const mix = (c: Id): number => {
      const t = this.b.getTransition(c);
      return t === null ? 0 : this.b.getDuration(t);
    };
    const before = list.find((c) => mix(c) > 0 && this.next(c) === id);
    return Math.max(
      0.02,
      Math.min(
        this.ev.duration(id) - (before === undefined ? 0 : mix(before)),
        this.ev.duration(next) - mix(next),
      ) * 0.9,
    );
  }

  setTransitionDuration(id: Id, seconds: number): void {
    const t = this.b.getTransition(id);
    const next = this.next(id);
    if (t === null) {
      return;
    }
    if (next !== null) {
      seconds = Math.min(seconds, this.mixable(id, next));
    }
    this.b.setDuration(t, seconds);
    if (next !== null && !this.ev.isAutoTrack(this.b.getParent(id))) {
      this.overlap(id, next, seconds);
    }
  }

  private overlap(id: Id, next: Id, seconds: number): void {
    const gap = (): number => seconds - (this.ev.end(id) - this.ev.start(next));
    if (Math.abs(gap()) < EPS) {
      return;
    }
    if (gap() > 0) {
      this.trimEnd(this.capture(id), gap());
      if (gap() > EPS) {
        this.trimStart(this.capture(next), -gap());
      }
    } else {
      this.trimEnd(this.capture(id), gap());
    }
    // Not enough footage on either side: slide everything after the cut left.
    if (gap() > EPS) {
      const d = gap();
      const from = this.ev.start(next);
      for (const c of this.b.getChildren(this.b.getParent(id)!)) {
        if (this.ev.start(c) >= from - EPS) {
          this.b.setTimeOffset(c, this.b.getTimeOffset(c) - d);
        }
      }
    }
  }

  /** These layers, and the ones linked to them. */
  withLinked(ids: readonly Id[]): Id[] {
    const links = new Set(
      ids.flatMap((id) => (this.b.hasMetadata(id, 'link') ? [this.b.getMetadata(id, 'link')] : [])),
    );
    if (!links.size) {
      return [...ids];
    }
    const more = this.engine.store.all().filter(({ meta }) => links.has(meta['link'] ?? ''));
    return [...new Set([...ids, ...more.map(({ id }) => id)])];
  }

  /** Copies after the originals, keeping their distances and tracks. What has no room there gets a new track. */
  duplicate(ids: Id[]): Id[] {
    const from = Math.min(...ids.map((id) => this.ev.start(id)));
    const span = Math.max(...ids.map((id) => this.ev.end(id))) - from;
    const own = (id: Id): Id | null => {
      const t = this.b.getParent(id);
      return t !== null && this.b.getType(t).endsWith('/track') && !this.ev.isAutoTrack(t) ? t : null;
    };
    const room = new Map<Id, boolean>();
    const fresh = new Map<Id, Id>();
    const copies = ids.map((id) => this.b.duplicate(id));
    for (const id of ids) {
      const t = own(id);
      if (t !== null) {
        room.set(
          t,
          (room.get(t) ?? true) &&
            this.b
              .getChildren(t)
              .every(
                (c) =>
                  copies.includes(c) ||
                  this.ev.end(c) <= this.ev.start(id) + span + EPS ||
                  this.ev.start(c) >= this.ev.end(id) + span - EPS,
              ),
        );
      }
    }
    ids.forEach((id, i) => {
      const t = own(id);
      const copy = copies[i]!;
      if (t === null) {
        return;
      }
      const at = this.ev.start(id) + (room.get(t) ? span : 0);
      if (!room.get(t)) {
        if (!fresh.has(t)) {
          fresh.set(t, this.newTrack());
        }
        this.b.appendChild(fresh.get(t)!, copy);
      }
      this.startAt(copy, at);
    });
    this.apart(copies);
    renewTies(this.engine, copies);
    return copies;
  }

  private board: {
    blocks: Readonly<Record<number, Block>>;
    clips: { id: Id; start: number; track: Id | null }[];
  } | null = null;

  get copied(): boolean {
    return this.board !== null;
  }

  /** Keep clips as they are now, for `paste`. They can be changed or deleted afterwards. */
  copy(ids: Id[]): void {
    if (ids.length) {
      this.board = {
        blocks: { ...this.engine.store.state.blocks },
        clips: ids.map((id) => {
          const t = this.b.getParent(id);
          return {
            id,
            start: this.ev.start(id),
            track: t !== null && this.b.getType(t).endsWith('/track') ? t : null,
          };
        }),
      };
    }
  }

  /** What was copied, as clips that belong to nothing, paired with the clips that would take from them. */
  private lend<T>(clips: Id[], use: (from: Id, to: Id[]) => T): T[] {
    if (!this.board) {
      return [];
    }
    const { blocks, clips: copied } = this.board;
    const sound = (type: string): boolean => type === 'audio';
    const heard = copied.find((c) => sound(blocks[c.id]!.type));
    const seen = copied.find((c) => !sound(blocks[c.id]!.type));
    return (
      [
        [seen ?? heard, clips.filter((c) => !this.isSound(c))],
        [heard ?? seen, clips.filter((c) => this.isSound(c))],
      ] as const
    ).flatMap(([c, to]) => {
      if (!c || !to.length) {
        return [];
      }
      const copy = this.b.revive(blocks, c.id);
      try {
        return [use(copy, to)];
      } finally {
        this.b.destroy(copy);
      }
    });
  }

  /** What `pasteAttributes` could put on these clips. */
  attributesFor(clips: Id[]): Attribute[] {
    if (!this.board) {
      return [];
    }
    const { blocks, clips: copied } = this.board;
    const all = new Set(copied.map((c) => blocks[c.id]!));
    const can = (type: string, media: string | null, a: Attribute): boolean =>
      a === 'sound' || a === 'speed'
        ? type === 'audio' || media === 'fill/video'
        : type !== 'audio' &&
          (a !== 'crop' && a !== 'style' ? true : type === 'graphic' || (a === 'style' && type === 'text'));
    return ATTRIBUTES.filter(
      (a) =>
        [...all].some((b) => can(b.type, b.fill === null ? null : blocks[b.fill]!.type, a)) &&
        clips.some((c) => {
          const m = this.mediaOf(c);
          return can(this.b.getType(c).slice(13), m === null ? null : this.b.getType(m).slice(13), a);
        }),
    );
  }

  /** Put how the copied clip looks, moves and sounds onto others. Leaves their footage, place and length alone, save for `speed`. */
  pasteAttributes(
    clips: Id[],
    which: readonly Attribute[] = ATTRIBUTES.filter((a) => a !== 'speed'),
  ): Attribute[] {
    if (!this.board) {
      throw new EngineError('Copy a clip first');
    }
    const done = new Set(this.lend(clips, (from, to) => putAttributes(this.engine, from, to, which)).flat());
    return ATTRIBUTES.filter((a) => done.has(a));
  }

  /** Put what was copied at a time, on the tracks it came from where there is room, with its distances. Returns the new clips. */
  paste(at = this.now()): Id[] {
    if (!this.board) {
      return [];
    }
    const { blocks, clips } = this.board;
    const from = Math.min(...clips.map((c) => c.start));
    const root = this.root();
    const homes = new Map<Id | null, Id>();
    const out: Id[] = [];
    for (const c of clips) {
      const copy = this.b.revive(blocks, c.id);
      const start = at + c.start - from;
      const mates = clips.filter((x) => x.track === c.track);
      if (!homes.has(c.track)) {
        const t = c.track;
        const same =
          t !== null &&
          this.b.isValid(t) &&
          this.b.getParent(t) === root &&
          this.b.getBool(t, 'selectionEnabled') &&
          !this.ev.isAutoTrack(t);
        const sound = this.b.getType(copy).endsWith('/audio');
        const lasts = (x: Id): number =>
          (blocks[x]!.props['playback/duration'] as number | undefined) ?? this.ev.duration(copy);
        homes.set(
          t,
          same &&
            (!this.b.getChildren(t).length || this.b.trackKind(t) === (sound ? 'audio' : 'video')) &&
            mates.every((x) => this.free(t, at + x.start - from, at + x.start - from + lasts(x.id), -1))
            ? t
            : this.newTrack(),
        );
      }
      this.b.appendChild(homes.get(c.track)!, copy);
      this.startAt(copy, start);
      out.push(copy);
    }
    this.apart(out);
    renewTies(this.engine, out);
    return out;
  }

  /** Without a timeline a copy would hide the original exactly, so it goes a little to the side. */
  private apart(copies: readonly Id[]): void {
    if (this.ev.still) {
      const by = Math.round(Math.min(this.b.getWidth(this.root()!), this.b.getHeight(this.root()!)) * 0.03);
      for (const id of copies) {
        this.b.setPosition(id, this.b.getPositionX(id) + by, this.b.getPositionY(id) + by);
      }
    }
  }

  /** Paste, moving everything after that time along to make room. */
  pasteInsert(at = this.now()): Id[] {
    if (!this.board) {
      return [];
    }
    const from = Math.min(...this.board.clips.map((c) => c.start));
    const { blocks } = this.board;
    const length = Math.max(
      ...this.board.clips.map(
        (c) => c.start - from + ((blocks[c.id]!.props['playback/duration'] as number | undefined) ?? 0),
      ),
    );
    this.cuts.makeRoom(at, length, this.board.clips[0]!.track);
    return this.paste(at);
  }

  private mapValues(id: Id, property: string, f: (v: number) => number): void {
    const keys = this.b.getTimedKeyframes(id, property);
    if (keys.length) {
      this.b.setTimedKeyframes(
        id,
        property,
        keys.map((k) =>
          k.value.type === 'Float' ? { ...k, value: { type: 'Float', value: f(k.value.value) } } : k,
        ),
      );
    } else {
      this.b.setFloat(id, property, f(this.b.getFloat(id, property)));
    }
  }

  /** Change the frame. Full-frame clips keep filling it; everything else keeps its relative place and shrinks if it no longer fits. */
  resizeFrame(width: number, height: number): void {
    const B = this.b;
    const p = this.page();
    if (p === null) {
      throw new Error('There is no scene yet');
    }
    const w = B.getWidth(p);
    const h = B.getHeight(p);
    const visit = (id: Id): void => {
      for (const c of B.getChildren(id)) {
        const type = B.getType(c);
        if (type.endsWith('/track')) {
          visit(c);
          continue;
        }
        if (type.endsWith('/audio')) {
          continue;
        }
        const x = B.getPositionX(c);
        const y = B.getPositionY(c);
        const fw = B.getFrameWidth(c);
        const fh = B.getFrameHeight(c);
        if (
          type.endsWith('/graphic') &&
          Math.abs(fw - w) < 2 &&
          Math.abs(fh - h) < 2 &&
          Math.abs(x) < 2 &&
          Math.abs(y) < 2
        ) {
          B.setSize(c, width, height);
          continue;
        }
        const k = Math.min(1, (0.9 * width) / fw, (0.9 * height) / fh);
        if (k < 1) {
          for (const axis of ['transform/scale/x', 'transform/scale/y']) {
            this.mapValues(c, axis, (v) => v * k);
          }
        }
        this.mapValues(c, 'position/x', (v) => ((v + fw / 2) / w) * width - fw / 2);
        this.mapValues(c, 'position/y', (v) => ((v + fh / 2) / h) * height - fh / 2);
      }
    };
    visit(p);
    B.setSize(p, width, height);
  }

  /** Show or hear one track alone, and the way it was before when asked again. Hidden and muted tracks stay so afterwards. Returns whether it is alone now. */
  soloTrack(id: Id): boolean {
    const { b } = this;
    const parent = b.getParent(id);
    const sound = (x: Id): boolean =>
      b.getType(x).endsWith('/audio') || (b.getType(x).endsWith('/track') && b.trackKind(x) === 'audio');
    if (parent === null) {
      throw new EngineError('This track is not on a timeline');
    }
    const mine = b.getChildren(parent).filter((x) => sound(x) === sound(id));
    const key = sound(id) ? 'nle/solo-sound' : 'nle/solo-picture';
    const note = (x: Id): string | null => (b.hasMetadata(x, key) ? b.getMetadata(x, key) : null);
    const alone = sound(id)
      ? b.getBool(id, 'playback/solo') && mine.every((x) => x === id || !b.getBool(x, 'playback/solo'))
      : note(id)?.startsWith('alone') === true && b.isVisible(id);
    // Back to how things were, also when moving from one track to another.
    for (const x of mine) {
      const was = note(x);
      if (sound(id)) {
        if (b.getBool(x, 'playback/solo')) {
          b.setBool(x, 'playback/solo', false);
        }
        if (was === 'alone off') {
          b.setMuted(x, true);
        }
      } else if (was === 'hidden') {
        b.setVisible(x, true);
      } else if (was === 'alone off') {
        b.setVisible(x, false);
      }
      if (was !== null) {
        b.removeMetadata(x, key);
      }
    }
    if (alone) {
      return false;
    }
    if (sound(id)) {
      b.setMetadata(id, key, b.isMuted(id) ? 'alone off' : 'alone');
      b.setMuted(id, false);
      b.setBool(id, 'playback/solo', true);
      return true;
    }
    b.setMetadata(id, key, b.isVisible(id) ? 'alone' : 'alone off');
    b.setVisible(id, true);
    for (const x of mine) {
      if (x !== id && b.isVisible(x)) {
        b.setMetadata(x, key, 'hidden');
        b.setVisible(x, false);
      }
    }
    return true;
  }

  /** A row of its own for something new. Without a timeline there are no rows, so that is the page. */
  newTrack(index?: number): Id {
    const page = this.root()!;
    if (this.ev.still) {
      return page;
    }
    const track = this.b.create('track', true);
    this.b.setBool(track, 'track/automaticallyManageBlockOffsets', false);
    if (index === undefined) {
      this.b.appendChild(page, track);
    } else {
      this.b.insertChild(page, track, index);
    }
    return track;
  }

  /** Drop tracks nothing is left on. */
  /** Pin a clip's corners to four points of the frame, clockwise from the top left. */
  pin(id: Id, corners: readonly (readonly [number, number])[]): void {
    if (corners.length !== 4) {
      throw new EngineError('A corner pin needs four corners, clockwise from the top left');
    }
    const { evaluator: ev } = this.engine.runtime;
    const now = this.now();
    const { width, height } = ev.size(id, now);
    const back = invert(ev.worldMatrix(id, now));
    const own = corners.map(([x, y]) => {
      const q = transformPoint(back, x, y);
      return [q.x, q.y] as const;
    });
    if (!onto(width, height, own as unknown as Quad)) {
      throw new EngineError(
        'Those corners do not make a surface: keep them in order, clockwise, and out of one line',
      );
    }
    this.b.setBool(id, 'pin/enabled', true);
    for (const k of ['tilt/x', 'tilt/y']) {
      if (this.get<number>(id, k)) {
        this.set(id, k, 0);
      }
    }
    own.forEach(([x, y], i) => {
      this.set(id, `pin/${CORNERS[i]!}/x`, x / width - PLACES[i]![0]);
      this.set(id, `pin/${CORNERS[i]!}/y`, y / height - PLACES[i]![1]);
    });
  }

  /** Corners back where they belong. */
  unpin(id: Id): void {
    for (const c of CORNERS) {
      for (const k of ['x', 'y']) {
        this.b.removeKeyframes(id, `pin/${c}/${k}`);
        this.b.setFloat(id, `pin/${c}/${k}`, 0);
      }
    }
    this.b.setBool(id, 'pin/enabled', false);
  }

  tidy(): void {
    const root = this.root();
    const page = this.page();
    if (root === null) {
      return;
    }
    for (const c of this.b.getChildren(root)) {
      if (
        this.b.getType(c).endsWith('/track') &&
        !this.b.getChildren(c).length &&
        this.b.getEnum(c, 'track/kind') === 'Auto'
      ) {
        this.b.destroy(c);
      }
    }
    // A nested sequence that was emptied is gone, and the timeline steps back out of it.
    if (root !== page && !this.b.getChildren(root).some((c) => this.b.getChildren(c).length)) {
      this.b.destroy(root);
      this.opened = null;
      this.tidy();
    }
  }

  /** The clip's color correction, made if there is none. `fresh` puts everything else back to neutral. */
  color(id: Id, values: Record<string, unknown> = {}, fresh = false): Id {
    const B = this.b;
    const now = B.getEffects(id).find((e) => B.getType(e).endsWith('effect/color'));
    let e = now;
    if (e === undefined) {
      e = B.createEffect('color', true);
      B.insertEffect(id, e, 0);
    } else if (fresh) {
      for (const k of Object.keys(propertiesOf('effect/color'))) {
        if (k.startsWith('effect/color/') && !k.startsWith('effect/color/lut')) {
          if (this.animated(e, k)) {
            B.removeKeyframes(e, k);
          }
          this.engine.asset.setAny(e, k, propertiesOf('effect/color')[k]!.default);
        }
      }
    }
    for (const [k, v] of Object.entries(values)) {
      this.set(e, k.startsWith('effect/') ? k : `effect/color/${k}`, v as PropertyValue);
    }
    return e;
  }

  /** Set sound values on a clip's media, a track or the page. `fresh` starts from neutral. */
  sound(id: Id, values: Record<string, unknown>, fresh = false): void {
    const on = /\/(track|page)$/.test(this.b.getType(id)) ? id : (this.mediaOf(id) ?? id);
    const known = propertiesOf(this.b.getType(on).slice(13));
    if (fresh) {
      for (const k of Object.keys(known)) {
        if (k.startsWith('sound/') && !['sound/pan', 'sound/gain'].includes(k)) {
          this.engine.asset.setAny(on, k, known[k]!.default);
        }
      }
    }
    for (const [k, v] of Object.entries(values)) {
      const full = [`sound/${k}`, k].find((x) => x in known);
      if (!full) {
        throw new EngineError(
          `There is no sound setting "${k}". There are: ${Object.keys(known)
            .filter((x) => /^(sound|duck)\//.test(x))
            .join(', ')}`,
        );
      }
      this.engine.asset.setAny(on, full, v);
    }
  }

  /** The clips whose sound is heard for a clip: itself, or the sound that is linked to it. */
  heard(id: Id): Id[] {
    return this.cuts.linked(id).filter((c) => {
      const m = this.mediaOf(c);
      return m !== null && !this.b.isMuted(m);
    });
  }

  /** What a clip does when other sound plays with it, and by how many dB it goes down. 0 is as much as it takes. */
  ducking(id: Id): { mode: 'Duck' | 'Lead' | 'Off'; amount: number; track: Id } | null {
    const ev = this.engine.runtime.evaluator;
    const m = this.mediaOf(id);
    let track = this.b.getParent(id);
    while (track !== null && !this.b.getType(track).endsWith('/track')) {
      track = this.b.getParent(track);
    }
    return m === null || track === null
      ? null
      : { mode: duckModeOf(ev, id, track), amount: amountOf(ev, id, track) ?? 0, track };
  }

  duck(ids: readonly Id[], to: { mode?: DuckMode; amount?: number }): Id[] {
    const all = [...new Set(ids.flatMap((id) => this.heard(id)))];
    for (const id of all) {
      const m = this.mediaOf(id)!;
      if (to.mode) {
        this.b.setEnum(m, 'duck/mode', 'Auto');
        const now = this.ducking(id);
        if (to.mode !== 'Auto' && now?.mode !== to.mode) {
          this.b.setEnum(m, 'duck/mode', to.mode);
        }
      }
      if (to.amount !== undefined) {
        this.b.setFloat(m, 'duck/amount', to.amount);
      }
    }
    const page = this.page();
    if (all.length && page !== null && (to.mode === 'Duck' || to.mode === 'Lead')) {
      this.b.setBool(page, 'duck/enabled', true);
    }
    return all;
  }

  /** An adjustment layer over everything, from a time on. */
  adjustment(at: number, length: number): Id {
    const id = this.b.create('adjustment', true);
    this.b.appendChild(this.newTrack(), id);
    this.startAt(id, at);
    this.b.setDuration(id, length);
    return id;
  }

  /** Whether a span on a track is free, ignoring one block. */
  free(track: Id, start: number, end: number, except: Id): boolean {
    return this.b
      .getChildren(track)
      .every((c) => c === except || this.ev.end(c) <= start + EPS || this.ev.start(c) >= end - EPS);
  }
}
export interface Trim {
  id: Id;
  media: Id | null;
  /** How far into its contents a group starts. */
  inner: number | null;
  offset: number;
  duration: number;
  auto: boolean;
  trim: number;
  map: Remap;
  total: number;
  looping: boolean;
  keys: { part: Id; property: string; keys: Keyframe[] }[];
}
