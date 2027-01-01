/** The cutting tools of a professional timeline. Each takes a snapshot first, so a drag can be recomputed from where it began. */
import { EngineError } from '../../core/errors';
import { Evaluator } from '../document/evaluator';
import type { Edits, Trim } from '../edits';
import type { SceneEngine } from '../engine';
import type { DesignBlockId, Keyframe } from '../document/types';

type Id = DesignBlockId;
const EPS = 1 / 240;
const clamp = (v: number, [low, high]: [number, number]): number =>
  Math.min(Math.max(v, low), Math.max(low, high));
interface Part {
  limits: [number, number];
  apply(d: number): void;
}
const both = (a: [number, number], b: [number, number]): [number, number] => [
  Math.max(a[0], b[0]),
  Math.min(a[1], b[1]),
];
export interface Range {
  start: number;
  end: number;
  /** A side nobody has marked yet: it stands at the start or the end of the timeline. */
  open?: 'start' | 'end';
}
/** A drag in progress: `move` takes the distance from the start and returns how far it got. */
export interface Drag {
  move(delta: number): number;
}

/** Magnetic tracks move their clips on their own. Whatever is linked to one of them goes along. */
export function carryLinks(engine: SceneEngine): void {
  const { store, runtime } = engine;
  const groups = new Map<string, Id[]>();
  for (const b of store.all()) {
    const k = b.meta['nle/link'];
    if (k !== undefined) {
      groups.set(k, [...(groups.get(k) ?? []), b.id]);
    }
  }
  if (!groups.size) {
    return;
  }
  const now = runtime.evaluator;
  const was = new Evaluator(() => store.committed, now.measureText);
  const had = (id: Id): boolean => !!store.committed.blocks[id];
  for (const ids of groups.values()) {
    const lead = ids.find((id) => had(id) && now.isAutoTrack(now.block(id).parent));
    if (lead === undefined) {
      continue;
    }
    const d = now.start(lead) - was.start(lead);
    if (Math.abs(d) < 1e-4) {
      continue;
    }
    for (const id of ids) {
      if (
        id !== lead &&
        had(id) &&
        !now.isAutoTrack(now.block(id).parent) &&
        Math.abs(now.start(id) - was.start(id)) < 1e-4
      ) {
        engine.block.setTimeOffset(id, Math.max(0, engine.block.getTimeOffset(id) + d));
      }
    }
  }
}
/** Whatever an edit or a linked clip did, two clips never share a spot on a track without a transition. Hairline overlaps are trimmed; otherwise the clip that arrived goes to a track with room. */
/** Copies are linked and grouped with each other, not with their originals. */
export function renewTies(engine: SceneEngine, ids: Id[], fresh = new Map<string, string>()): void {
  for (const id of ids) {
    for (const k of ['nle/link', 'nle/group']) {
      const old = engine.store.get(id).meta[k];
      if (old === undefined) {
        continue;
      }
      if (!fresh.has(k + old)) {
        fresh.set(k + old, globalThis.crypto.randomUUID());
      }
      engine.block.setMetadata(id, k, fresh.get(k + old)!);
    }
  }
}
export function keepApart(engine: SceneEngine): void {
  const {
    store,
    runtime: { evaluator: ev },
    block: b,
  } = engine;
  const was = store.committed;
  // A group changes length with what is inside it.
  const same = (id: Id): boolean =>
    was.blocks[id] === store.state.blocks[id] && (was.blocks[id]?.children ?? []).every(same);
  for (const t of store.all()) {
    if (t.type !== 'track' || t.parent === null || !store.has(t.parent) || ev.isAutoTrack(t.id)) {
      continue;
    }
    // Nothing on it changed.
    if (same(t.id)) {
      continue;
    }
    for (let i = 0, list = sorted(t.id); i + 1 < list.length; i++) {
      const a = list[i]!;
      const c = list[i + 1]!;
      const mix = b.getTransition(a);
      const over = ev.end(a) - ev.start(c) - (mix === null ? 0 : b.getDuration(mix));
      if (over < 0.004) {
        continue;
      }
      if (over < 0.06 && mix === null && ev.duration(a) - over > 0.03) {
        b.setDuration(a, ev.duration(a) - over);
        continue;
      }
      // The one that was already there stays.
      const kept = (id: Id): boolean =>
        was.blocks[id]?.parent === t.id &&
        was.blocks[id]!.props['playback/timeOffset'] === b.getTimeOffset(id);
      const goes = kept(c) && !kept(a) ? a : c;
      const from = ev.start(goes);
      const to = ev.end(goes);
      const kind = b.trackKind(t.id);
      const offset = b.getTimeOffset(goes);
      let home = b
        .getChildren(t.parent)
        .find(
          (x) =>
            x !== t.id &&
            b.getType(x).endsWith('/track') &&
            !ev.isAutoTrack(x) &&
            b.getBool(x, 'selectionEnabled') &&
            b.trackKind(x) === kind &&
            b.getChildren(x).every((o) => ev.end(o) <= from + EPS || ev.start(o) >= to - EPS),
        );
      if (home === undefined) {
        home = b.create('track', true);
        b.setBool(home, 'track/automaticallyManageBlockOffsets', false);
        b.insertChild(t.parent, home, b.getChildren(t.parent).indexOf(t.id) + 1);
      }
      b.appendChild(home, goes);
      b.setTimeOffset(goes, offset);
      list = sorted(t.id);
      i = -1;
    }
  }
  function sorted(t: Id): Id[] {
    return [...b.getChildren(t)].sort((x, y) =>
      Math.abs(ev.start(x) - ev.start(y)) < 1e-6 ? ev.end(x) - ev.end(y) : ev.start(x) - ev.start(y),
    );
  }
}
export class Cuts {
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {}

  private get b() {
    return this.engine.block;
  }

  private get ev() {
    return this.engine.runtime.evaluator;
  }

  /** Whether a ripple also moves other tracks and markers, so everything stays in sync. */
  get together(): boolean {
    return this.engine.editor.getSetting<boolean>('timeline/rippleAll');
  }

  // --- looking around ---
  tracks(): Id[] {
    const p = this.edits.root();
    return p === null ? [] : this.b.getChildren(p).filter((c) => this.b.getType(c).endsWith('/track'));
  }

  /** Captions that follow the sound are not cut themselves. */
  private open(track: Id): boolean {
    return this.b.getBool(track, 'selectionEnabled') && !this.edits.spoken.isLinked(track);
  }

  clips(track: Id): Id[] {
    return [...this.ev.layout(track).order];
  }

  trackOf(id: Id): Id | null {
    const t = this.b.getParent(id);
    return t !== null && this.b.getType(t).endsWith('/track') ? t : null;
  }

  private beside(id: Id): { before: Id | null; after: Id | null } {
    const t = this.trackOf(id);
    if (t === null) {
      return { before: null, after: null };
    }
    const l = this.clips(t);
    const i = l.indexOf(id);
    return { before: l[i - 1] ?? null, after: l[i + 1] ?? null };
  }

  private touches(a: Id | null, b: Id | null): boolean {
    return (
      (a !== null && b !== null && Math.abs(this.ev.end(a) - this.ev.start(b)) < 0.05) ||
      (a !== null && b !== null && this.b.getTransition(a) !== null)
    );
  }

  /** Every cut, in order. */
  cutsAt(): number[] {
    return [
      ...new Set(
        [
          0,
          ...this.tracks()
            .filter((t) => this.open(t))
            .flatMap((t) => this.clips(t).flatMap((c) => [this.ev.start(c), this.ev.end(c)])),
        ].map((v) => Math.round(v * 1e4) / 1e4),
      ),
    ].sort((a, b) => a - b);
  }

  nextEdit(from: number): number {
    return this.cutsAt().find((v) => v > from + 0.002) ?? from;
  }

  previousEdit(from: number): number {
    return (
      this.cutsAt()
        .reverse()
        .find((v) => v < from - 0.002) ?? 0
    );
  }

  /** The timeline a clip lies on: its page, or the nest it is in. */
  private level(id: Id): Id | null {
    const t = this.trackOf(id);
    return this.b.getParent(t ?? id);
  }

  /** Clips that carry the same tie, without those that ended up in a nest or on another timeline. */
  private tied(id: Id, tie: 'nle/link' | 'nle/group', key: string): Id[] {
    const at = this.level(id);
    return (this.engine.store.sharing(tie).get(key) ?? []).filter(
      (x) => x === id || at === null || this.level(x) === at,
    );
  }

  // --- linked picture and sound ---
  linked(id: Id): Id[] {
    const key = this.b.hasMetadata(id, 'nle/link') ? this.b.getMetadata(id, 'nle/link') : null;
    return key === null ? [id] : this.tied(id, 'nle/link', key);
  }

  // --- groups: clips that stay on their own tracks and are picked, moved and deleted as one ---
  private groupKey(id: Id): string | undefined {
    return this.engine.store.get(id).meta['nle/group'];
  }

  /** Everything that is picked along with a clip: its group, and what is linked to any of them. */
  family(id: Id): Id[] {
    const found = new Set<Id>([id]);
    for (const x of found) {
      const key = this.groupKey(x);
      if (key !== undefined) {
        for (const b of this.tied(x, 'nle/group', key)) {
          found.add(b);
        }
      }
      for (const l of this.linked(x)) {
        found.add(l);
      }
    }
    return [...found];
  }

  families(ids: Id[]): Id[] {
    return [...new Set(ids.flatMap((id) => this.family(id)))];
  }

  grouped(id: Id): boolean {
    const key = this.groupKey(id);
    return key !== undefined && this.tied(id, 'nle/group', key).length > 1;
  }

  group(ids: Id[]): Id[] {
    const all = this.families(ids);
    if (all.length < 2) {
      throw new EngineError('Pick two or more clips to group');
    }
    const key = globalThis.crypto.randomUUID();
    for (const id of all) {
      this.b.setMetadata(id, 'nle/group', key);
    }
    return all;
  }

  /** Take clips' groups apart. Links between picture and sound stay. */
  degroup(ids: Id[]): void {
    const keys = new Set(ids.map((id) => this.groupKey(id)).filter((k) => k !== undefined));
    for (const b of this.engine.store.all()) {
      if (keys.has(b.meta['nle/group'] ?? '')) {
        this.b.removeMetadata(b.id, 'nle/group');
      }
    }
  }

  /** Move clips together: by some seconds, and by tracks of their own kind, up when positive. Distances between them stay. Returns how far they really went. */
  shift(
    ids: Id[],
    by: number,
    tracks: { picture?: number; sound?: number } = {},
  ): { by: number; picture: number; sound: number } {
    const free = ids.filter((id) => {
      const t = this.trackOf(id);
      return t !== null && this.open(t) && !this.ev.isAutoTrack(t);
    });
    const loose = ids.filter((id) => this.trackOf(id) === null);
    if (!free.length && !loose.length) {
      return { by: 0, picture: 0, sound: 0 };
    }
    const d = Math.max(by, -Math.min(...[...free, ...loose].map((id) => this.ev.start(id))));
    const was = new Map([...free, ...loose].map((id) => [id, this.ev.start(id)]));
    const went = { by: d, picture: 0, sound: 0 };
    for (const [name, kind] of [
      ['picture', 'video'],
      ['sound', 'audio'],
    ] as const) {
      // Tracks from the bottom up. Sound is shown the other way round, so up is down there.
      const list = this.tracks().filter(
        (t) => this.b.trackKind(t) === kind && this.open(t) && !this.ev.isAutoTrack(t),
      );
      const mine = free.filter((id) => list.includes(this.trackOf(id)!));
      const at = mine.map((id) => list.indexOf(this.trackOf(id)!));
      if (!mine.length) {
        continue;
      }
      const n = Math.max(
        -Math.min(...at),
        Math.min(list.length - 1 - Math.max(...at), Math.round(tracks[name] ?? 0)),
      );
      went[name] = n;
      if (n) {
        mine.forEach((id, i) => this.b.appendChild(list[at[i]! + n]!, id));
      }
    }
    for (const [id, at] of was) {
      this.edits.startAt(id, at + d);
    }
    return went;
  }

  /** The sound that belongs to a picture, or the picture to a sound: the same file, playing at the same time, in step if there is one. Null when it has a partner already. */
  partner(id: Id): Id | null {
    const M = this.edits.markers;
    const uri = M.uriOf(id);
    const sound = (c: Id): boolean => this.b.getType(c).endsWith('/audio');
    if (!uri || this.linked(id).length > 1) {
      return null;
    }
    const off = (c: Id): number => this.b.getTrimOffset(this.edits.mediaOf(c)!) - this.ev.start(c);
    const shared = (c: Id): number =>
      Math.min(this.ev.end(c), this.ev.end(id)) - Math.max(this.ev.start(c), this.ev.start(id));
    const all = this.tracks()
      .filter((t) => this.b.trackKind(t) === (sound(id) ? 'video' : 'audio'))
      .flatMap((t) => this.clips(t))
      .filter(
        (c) => sound(c) !== sound(id) && this.linked(c).length < 2 && shared(c) > 0.01 && M.uriOf(c) === uri,
      );
    const step = (c: Id): number => (Math.abs(off(c) - off(id)) < 0.05 ? 1 : 0);
    return all.sort((a, b) => step(b) - step(a) || shared(b) - shared(a))[0] ?? null;
  }

  unlink(ids: Id[]): void {
    for (const id of new Set(ids.flatMap((x) => this.linked(x)))) {
      if (this.b.hasMetadata(id, 'nle/link')) {
        this.b.removeMetadata(id, 'nle/link');
      }
    }
  }

  link(ids: Id[]): void {
    const key = globalThis.crypto.randomUUID();
    for (const id of ids) {
      this.b.setMetadata(id, 'nle/link', key);
    }
  }

  /** An audio track with room for a span, or a new one. */
  soundTrack(start: number, end: number): Id {
    return this.freeSound(start, end) || this.edits.newTrack();
  }

  /** The first audio track with room for a span, or 0. */
  freeSound(start: number, end: number): Id {
    return (
      this.tracks().find(
        (t) =>
          this.b.trackKind(t) === 'audio' &&
          this.open(t) &&
          !this.ev.isAutoTrack(t) &&
          this.edits.free(t, start, end, -1),
      ) ?? 0
    );
  }

  /** Give a new video's sound a track of its own, if it has any and the setting asks for it. */
  async separate(id: Id): Promise<Id | null> {
    const media = this.edits.mediaOf(id);
    if (
      media === null ||
      this.b.getType(id).endsWith('/audio') ||
      !this.engine.editor.getSetting<boolean>('timeline/separateAudio')
    ) {
      return null;
    }
    const info = await this.engine.runtime
      .probe(this.b.getString(media, 'fill/video/fileURI'))
      .catch(() => null);
    return info?.hasAudio && this.b.isValid(id) && !this.b.isMuted(media) ? this.detachAudio(id) : null;
  }

  /** Put a video's sound on a track of its own, where it can be cut separately. Returns the new clip, the first when the file has several soundtracks. */
  detachAudio(id: Id): Id {
    const { b } = this;
    const media = this.edits.mediaOf(id);
    if (media === null || b.getType(id).endsWith('/audio')) {
      throw new EngineError('This clip has no sound to detach');
    }
    const a = b.create('audio', true);
    b.setString(a, 'audio/fileURI', b.getString(media, 'fill/video/fileURI'));
    b.setDouble(a, 'audio/totalDuration', b.getAVResourceTotalDuration(media));
    for (const p of [
      'playback/trimOffset',
      'playback/trimLength',
      'playback/looping',
      'playback/volume',
      'playback/speed',
      'playback/fadeIn/duration',
      'playback/fadeOut/duration',
    ]) {
      this.engine.asset.setAny(a, p, this.ev.raw(media, p));
    }
    for (const p of ['playback/volume', 'playback/speed']) {
      const keys = b.getTimedKeyframes(media, p);
      if (keys.length) {
        b.setTimedKeyframes(a, p, keys);
      }
    }
    b.setDuration(a, b.getDuration(id));
    b.setName(a, b.getName(id));
    b.appendChild(this.soundTrack(this.ev.start(id), this.ev.end(id)), a);
    this.edits.startAt(a, this.ev.start(id));
    b.setMuted(media, true);
    // A camera or a mix can hold several soundtracks. Each gets its own clip.
    const sounds = this.engine.runtime.sounds(b.getString(media, 'fill/video/fileURI')) ?? [];
    const more: Id[] = [];
    if (sounds.length > 1) {
      b.setInt(a, 'audio/trackIndex', 0);
      for (const s of sounds.slice(1)) {
        const c = b.duplicate(a, false);
        b.setInt(c, 'audio/trackIndex', s.trackIndex);
        b.appendChild(this.soundTrack(this.ev.start(id), this.ev.end(id)), c);
        this.edits.startAt(c, this.ev.start(id));
        more.push(c);
      }
    }
    this.link([id, a, ...more]);
    return a;
  }

  // --- moving what comes after ---
  /** Remember where everything from `from` on sits; the result moves it all. */
  private following(
    from: number,
    own: (Id | null)[],
    except: Id[] = [],
    careful = false,
  ): (delta: number) => void {
    const { b, ev } = this;
    const groups = this.tracks()
      .filter((t) => !ev.isAutoTrack(t) && (own.includes(t) || (this.together && this.open(t))))
      .map((t) => {
        const all = this.clips(t).filter((c) => !except.includes(c));
        const later = all.filter((c) => ev.start(c) >= from - EPS);
        const earlier = all.filter((c) => !later.includes(c));
        // How far left this track can go before it would run into a clip that stays.
        return {
          own: own.includes(t),
          room: later.length ? ev.start(later[0]!) - Math.max(0, ...earlier.map((c) => ev.end(c))) : 0,
          later: later.map((c) => [c, b.getTimeOffset(c)] as const),
        };
      });
    const markers = this.together ? this.engine.scene.getMarkers() : [];
    return (delta) => {
      for (const g of groups) {
        const d = (careful || !g.own) && delta < 0 && -delta > g.room + EPS ? 0 : delta;
        for (const [c, at] of g.later) {
          b.setTimeOffset(c, Math.max(0, at + d));
        }
      }
      if (markers.some((m) => m.time >= from - EPS)) {
        this.engine.scene.setMarkers(
          markers.map((m) => (m.time >= from - EPS ? { ...m, time: Math.max(0, m.time + delta) } : m)),
        );
      }
    };
  }

  /** Move what comes after some clips. `was` is how long they were, when they have changed since. */
  shiftAfter(ids: Id[], by: number, was?: number): void {
    const from = Math.max(...ids.map((c) => this.ev.start(c) + (was ?? this.ev.duration(c))));
    this.following(
      from,
      ids.map((c) => this.trackOf(c)),
      ids,
    )(by);
  }

  /** Linked clips whose edge is in the same place, so they are cut together. */
  partners(id: Id, edge: 'start' | 'end' | 'both', alone = false): Id[] {
    if (alone) {
      return [];
    }
    const at = (c: Id): boolean =>
      (edge === 'end' || Math.abs(this.ev.start(c) - this.ev.start(id)) < 0.02) &&
      (edge === 'start' || Math.abs(this.ev.end(c) - this.ev.end(id)) < 0.02);
    return this.linked(id).filter((c) => c !== id && at(c));
  }

  private joined(parts: Part[], after?: (d: number) => void): Drag {
    const limits = parts.map((p) => p.limits).reduce(both);
    return {
      move: (d) => {
        d = clamp(d, limits);
        for (const p of parts) {
          p.apply(d);
        }
        after?.(d);
        return d;
      },
    };
  }

  // --- trims. Linked clips are cut together unless `alone`. ---
  /** Trim one edge and close or open the timeline behind it. */
  ripple(id: Id, edge: 'start' | 'end', alone = false): Drag {
    const ids = [id, ...this.partners(id, edge, alone)];
    const trims = ids.map((c) => this.edits.capture(c));
    const after = this.following(
      this.ev.end(id),
      ids.map((c) => this.trackOf(c)),
      ids,
    );
    return this.joined(
      trims.map((t) =>
        edge === 'end'
          ? { limits: this.edits.tailRange(t), apply: (d: number) => void this.edits.trimEnd(t, d) }
          : {
              limits: this.edits.headRange(t, true),
              apply: (d: number) => void this.edits.trimStart(t, d, true),
            },
      ),
      (d) => after(edge === 'end' ? d : -d),
    );
  }

  private rollOne(left: Id, right: Id): Part {
    const a = this.edits.capture(left);
    const b = this.edits.capture(right);
    return {
      limits: both(this.edits.tailRange(a), this.edits.headRange(b)),
      apply: (d) => {
        this.edits.trimEnd(a, d);
        this.edits.trimStart(b, d);
      },
    };
  }

  /** Move the cut between two clips without moving anything else. */
  roll(left: Id, right: Id, alone = false): Drag {
    const more = this.partners(left, 'end', alone).flatMap((l) => {
      const r = this.beside(l).after;
      return r !== null && this.touches(l, r) ? [this.rollOne(l, r)] : [];
    });
    return this.joined([this.rollOne(left, right), ...more]);
  }

  /** Show a different part of the source in the same place. Positive moves to later footage. */
  slip(id: Id, alone = false): Drag {
    if (this.edits.mediaOf(id) === null) {
      throw new EngineError('Only video and sound can be slipped');
    }
    return this.joined(
      [id, ...this.partners(id, 'both', alone)].map((c) => {
        const t = this.edits.capture(c);
        return {
          limits: [-t.trim, Math.max(0, t.total - t.trim - t.map.at(t.duration))],
          apply: (d) => this.b.setTrimOffset(t.media!, t.trim + d),
        };
      }),
    );
  }

  /** Move a clip between its neighbors, which give and take the time. */
  slide(id: Id, alone = false): Drag {
    return this.joined([id, ...this.partners(id, 'both', alone)].map((c) => this.slideOne(c)));
  }

  private slideOne(id: Id): Part {
    const { before, after } = this.beside(id);
    const t = this.edits.capture(id);
    const prev = before !== null && this.touches(before, id) ? this.edits.capture(before) : null;
    const next = after !== null && this.touches(id, after) ? this.edits.capture(after) : null;
    let limits: [number, number] = [
      prev ? -Infinity : -(this.ev.start(id) - (before === null ? 0 : this.ev.end(before))),
      next || after === null ? Infinity : this.ev.start(after) - this.ev.end(id),
    ];
    if (prev) {
      limits = both(limits, this.edits.tailRange(prev));
    }
    if (next) {
      limits = both(limits, this.edits.headRange(next));
    }
    return {
      limits,
      apply: (d) => {
        if (prev) {
          this.edits.trimEnd(prev, d);
        }
        if (!t.auto) {
          this.b.setTimeOffset(id, t.offset + d);
        }
        if (next) {
          this.edits.trimStart(next, d);
        }
      },
    };
  }

  /** Drag an edge to play the same footage faster or slower. */
  stretch(id: Id, edge: 'start' | 'end', alone = false): Drag {
    if (this.edits.mediaOf(id) === null) {
      throw new EngineError('Only video and sound can change speed');
    }
    return this.joined([id, ...this.partners(id, 'both', alone)].map((c) => this.stretchOne(c, edge)));
  }

  private stretchOne(id: Id, edge: 'start' | 'end'): Part {
    const t = this.edits.capture(id);
    const media = t.media!;
    const source = t.map.at(t.duration);
    const { before, after } = this.beside(id);
    const room = t.auto
      ? Infinity
      : edge === 'end'
        ? after === null
          ? Infinity
          : this.ev.start(after) - this.ev.start(id)
        : this.ev.end(id) - (before === null ? 0 : this.ev.end(before));
    const least = source / 8 - t.duration;
    const most = Math.min(source / 0.0625, room) - t.duration;
    return {
      limits: edge === 'end' ? [least, most] : [-most, -least],
      apply: (d) => {
        const length = t.duration + (edge === 'end' ? d : -d);
        const k = length / t.duration;
        for (const { part, property, keys } of t.keys) {
          this.b.setTimedKeyframes(
            part,
            property,
            keys.map((x): Keyframe => ({
              ...x,
              time: x.time * k,
              ...(property === 'playback/speed'
                ? { value: { type: 'Float', value: (x.value.value as number) / k } }
                : {}),
            })),
          );
        }
        if (t.map.constant !== null) {
          this.engine.asset.setAny(media, 'playback/speed', source / length);
        }
        this.b.setDuration(id, length);
        if (edge === 'start' && !t.auto) {
          this.b.setTimeOffset(id, t.offset + t.duration - length);
        }
      },
    };
  }

  // --- ranges ---
  /** In and out on the timeline. */
  get range(): Range | null {
    const p = this.edits.page();
    return p !== null && this.b.hasMetadata(p, 'nle/range')
      ? JSON.parse(this.b.getMetadata(p, 'nle/range'))
      : null;
  }

  set range(r: Range | null) {
    const p = this.edits.page();
    if (p === null) {
      return;
    }
    if (r && r.end - r.start > 0.01) {
      this.b.setMetadata(p, 'nle/range', JSON.stringify(r));
    } else if (this.b.hasMetadata(p, 'nle/range')) {
      this.b.removeMetadata(p, 'nle/range');
    }
  }

  private spans(id: Id, at: number): boolean {
    return this.ev.start(id) < at - EPS && this.ev.end(id) > at + EPS;
  }

  /** Cut every clip that crosses a time. Returns the new right halves. */
  cutAt(at: number, tracks = this.tracks().filter((t) => this.open(t))): Id[] {
    // A cut through a transition ends it, as in any editor: there is no longer a whole one to play.
    for (const t of tracks) {
      if (!this.ev.isAutoTrack(t)) {
        for (const a of this.clips(t)) {
          const next = this.b.getTransition(a) === null ? null : this.edits.next(a);
          if (next !== null && this.ev.start(next) <= at + EPS && this.ev.end(a) >= at - EPS) {
            this.edits.transition(a, null);
          }
        }
      }
    }
    return tracks.flatMap((t) =>
      this.clips(t)
        .filter((c) => this.spans(c, at))
        .flatMap((c) => (this.spans(c, at) ? [this.b.split(c, at - this.ev.start(c))] : [])),
    ); // Cutting one of two clips under a transition can move the other away.
  }

  /** Empty a span, leaving a gap. */
  lift(r: Range, tracks = this.tracks().filter((t) => this.open(t) && !this.ev.isAutoTrack(t))): void {
    this.cutAt(r.start, tracks);
    this.cutAt(r.end, tracks);
    for (const t of tracks) {
      for (const c of this.clips(t)) {
        if (this.ev.start(c) >= r.start - EPS && this.ev.end(c) <= r.end + EPS) {
          this.b.destroy(c);
        }
      }
    }
  }

  /** Take a span out and close up. */
  extract(r: Range): void {
    const auto = this.tracks().filter((t) => this.open(t) && this.ev.isAutoTrack(t));
    const free = this.tracks().filter((t) => this.open(t) && !this.ev.isAutoTrack(t));
    for (const list of [auto, free]) {
      this.cutAt(r.start, list);
      this.cutAt(r.end, list);
    }
    const gone = [...auto, ...free].flatMap((t) =>
      this.clips(t).filter((c) => this.ev.start(c) >= r.start - EPS && this.ev.end(c) <= r.end + EPS),
    );
    for (const c of gone) {
      this.b.destroy(c);
    }
    this.move(r.end, r.start - r.end, free);
    this.edits.tidy();
  }

  private move(from: number, delta: number, tracks: Id[]): void {
    for (const t of tracks) {
      for (const c of this.clips(t)) {
        if (this.ev.start(c) >= from - EPS) {
          this.b.setTimeOffset(c, Math.max(0, this.b.getTimeOffset(c) + delta));
        }
      }
    }
    const markers = this.engine.scene.getMarkers();
    if (this.together && markers.some((m) => m.time >= from - EPS)) {
      this.engine.scene.setMarkers(
        markers.map((m) => (m.time >= from - EPS ? { ...m, time: Math.max(0, m.time + delta) } : m)),
      );
    }
  }

  /** Open `length` seconds at a time, cutting whatever crosses it. */
  makeRoom(at: number, length: number, track: Id | null = null): void {
    const list = this.tracks().filter(
      (t) => !this.ev.isAutoTrack(t) && (t === track || (this.together && this.open(t))),
    );
    this.cutAt(at, list);
    this.move(at, length, list);
  }

  /** Delete clips and close the holes they leave. */
  rippleDelete(ids: Id[]): void {
    const spots = ids
      .map((id) => ({
        track: this.trackOf(id),
        start: this.ev.start(id),
        end: this.ev.end(id),
        auto: this.ev.isAutoTrack(this.b.getParent(id)),
      }))
      .sort((a, b) => b.start - a.start);
    for (const id of ids) {
      if (this.b.isValid(id)) {
        this.b.destroy(id);
      }
    }
    const closed: Range[] = [];
    for (const s of spots) {
      if (s.track === null || s.auto) {
        continue;
      }
      // Time that clips on other tracks already closed is gone, so only the rest is left to close.
      const end = this.together
        ? s.end -
          closed.reduce((sum, c) => sum + Math.max(0, Math.min(s.end, c.end) - Math.max(s.start, c.start)), 0)
        : s.end;
      if (end - s.start < EPS) {
        continue;
      }
      this.following(end, [s.track], [], true)(s.start - end);
      if (this.together) {
        closed.push({
          start: s.start,
          end: Math.max(s.end, ...closed.filter((c) => c.start <= s.end).map((c) => c.end)),
        });
      }
    }
    this.edits.tidy();
  }

  /** Close the gap at a time on a track. */
  closeGap(track: Id, at: number): void {
    const list = this.clips(track);
    const next = list.find((c) => this.ev.start(c) > at + EPS);
    const before = Math.max(0, ...list.filter((c) => this.ev.end(c) <= at + EPS).map((c) => this.ev.end(c)));
    if (next === undefined || list.some((c) => this.spans(c, at))) {
      throw new EngineError('There is no gap here');
    }
    this.following(this.ev.start(next), [track])(before - this.ev.start(next));
  }

  /** Trim to the playhead and close up: `head` drops what is before it, `tail` what is after. */
  trimTo(at: number, side: 'head' | 'tail', ids: Id[]): void {
    const list = ids.length
      ? ids
      : this.tracks()
          .filter((t) => this.open(t))
          .flatMap((t) => this.clips(t));
    const hit = list
      .filter((c) => this.spans(c, at))
      .sort((a, b) =>
        side === 'head' ? this.ev.start(b) - this.ev.start(a) : this.ev.end(a) - this.ev.end(b),
      )[0];
    if (hit === undefined) {
      throw new EngineError('No clip is under the playhead');
    }
    if (side === 'head') {
      this.ripple(hit, 'start').move(at - this.ev.start(hit));
    } else {
      this.ripple(hit, 'end').move(at - this.ev.end(hit));
    }
  }

  /** Everything from a time on, on one track or all. */
  from(at: number, track?: Id): Id[] {
    return (track === undefined ? this.tracks() : [track])
      .filter((t) => this.open(t))
      .flatMap((t) =>
        this.clips(t).filter(
          (c) => (this.ev.end(c) > at + EPS && this.ev.start(c) >= at - EPS) || this.spans(c, at),
        ),
      );
  }

  /** Everything up to a time, on one track or all. */
  until(at: number, track?: Id): Id[] {
    return (track === undefined ? this.tracks() : [track])
      .filter((t) => this.open(t))
      .flatMap((t) =>
        this.clips(t).filter(
          (c) => this.ev.start(c) < at - EPS && (this.ev.end(c) <= at + EPS || this.spans(c, at)),
        ),
      );
  }

  /** Show footage from one time of the file to another, as marking in and out on a clip opened from the timeline does. Stops at the neighbors. */
  showPart(id: Id, from: number | null, to: number | null): void {
    const m = this.edits.mediaOf(id);
    if (m === null || this.b.isReversed(m)) {
      return;
    }
    const rate = (): number => this.ev.remap(m).constant ?? 1;
    const auto = this.ev.isAutoTrack(this.trackOf(id));
    if (from !== null) {
      const l = [id, ...this.partners(id, 'start')];
      const d = Math.max(
        (from - this.ev.sourceAt(m, 0)) / rate(),
        ...l.map((c) => (auto ? -Infinity : Math.min(0, this.edits.room(c).from - this.ev.start(c)))),
      );
      for (const c of l) {
        this.edits.trimStart(this.edits.capture(c), d);
      }
    }
    if (to !== null) {
      const l = [id, ...this.partners(id, 'end')];
      const d = Math.min(
        (to - this.ev.sourceAt(m, 0)) / rate() - this.ev.duration(id),
        ...l.map((c) => (auto ? Infinity : Math.max(0, this.edits.room(c).to - this.ev.end(c)))),
      );
      for (const c of l) {
        this.edits.trimEnd(this.edits.capture(c), d);
      }
    }
  }

  /** The edit points nearest a time: on the clips given, else on the top track that has one there. Two clips that touch share one. */
  editNear(ids: Id[], at: number): { left: Id | null; right: Id | null; time: number }[] {
    const near = (c: Id): { left: Id | null; right: Id | null; time: number } => {
      const s = this.ev.start(c);
      const e = this.ev.end(c);
      const { before, after } = this.beside(c);
      const head = Math.abs(s - at) < Math.abs(e - at);
      return head
        ? { left: this.touches(before, c) ? before : null, right: c, time: s }
        : { left: c, right: this.touches(c, after) ? after : null, time: e };
    };
    const pool = ids.length
      ? ids
      : this.tracks()
          .filter((t) => this.open(t))
          .reverse()
          .flatMap((t) =>
            this.clips(t)
              .slice()
              .sort((a, b) => Math.abs(near(a).time - at) - Math.abs(near(b).time - at))
              .slice(0, 1),
          )
          .sort((a, b) => Math.abs(near(a).time - at) - Math.abs(near(b).time - at))
          .slice(0, 1);
    const out: { left: Id | null; right: Id | null; time: number }[] = [];
    for (const c of pool) {
      const e = near(c);
      if (
        !out.some((x) => (x.left !== null && x.left === e.left) || (x.right !== null && x.right === e.right))
      ) {
        out.push(e);
      }
    }
    return out;
  }

  /** Move the edit points nearest the playhead: both sides where clips touch, else the one edge. Returns how far the first went. */
  trimBy(ids: Id[], at: number, by: number | 'playhead'): number {
    const edits = this.editNear(ids, at);
    if (!edits.length) {
      throw new EngineError('There is no edit to move');
    }
    let went: number | null = null;
    const done = new Set<Id>();
    for (const e of edits) {
      if ([e.left, e.right].some((c) => c !== null && done.has(c))) {
        continue;
      }
      const d = by === 'playhead' ? at - e.time : by;
      let got = 0;
      if (e.left !== null && e.right !== null) {
        got = this.roll(e.left, e.right).move(d);
      } else if (e.left !== null) {
        for (const c of [e.left, ...this.partners(e.left, 'end')]) {
          got = this.edits.trimEnd(
            this.edits.capture(c),
            Math.min(d, this.edits.room(c).to - this.ev.end(c)),
          );
        }
      } else if (e.right !== null) {
        for (const c of [e.right, ...this.partners(e.right, 'start')]) {
          got = this.edits.trimStart(
            this.edits.capture(c),
            Math.max(d, this.edits.room(c).from - this.ev.start(c)),
          );
        }
      }
      for (const c of [e.left, e.right]) {
        if (c !== null) {
          this.linked(c).forEach((x) => done.add(x));
        }
      }
      went ??= got;
    }
    return went ?? 0;
  }

  /** The track new footage goes to: the selected clip's, else the lowest of its kind. */
  target(kind: 'video' | 'audio'): Id | null {
    const footage = (t: Id): boolean =>
      this.clips(t).some((c) => {
        const f = this.b.getType(c).endsWith('/graphic') ? this.b.getFill(c) : null;
        return f !== null && /\/(video|image)$/.test(this.b.getType(f));
      });
    const fits = (t: Id | null): t is Id =>
      t !== null && this.open(t) && this.b.trackKind(t) === kind && (kind === 'audio' || footage(t));
    return (
      this.b
        .findAllSelected()
        .map((c) => this.trackOf(c))
        .find(fits) ??
      this.tracks().find(fits) ??
      null
    );
  }

  /** Put a new clip in at a time: `insert` moves the rest along, `overwrite` replaces what is there. */
  put(id: Id, at: number, mode: 'insert' | 'overwrite', on?: Id): void {
    const kind = this.b.getType(id).endsWith('/audio') ? 'audio' : 'video';
    const length = this.b.getDuration(id);
    const track = on ?? this.target(kind);
    if (track !== null && this.ev.isAutoTrack(track)) {
      if (mode === 'overwrite') {
        this.cutAt(at, [track]);
        this.cutAt(at + length, [track]);
        for (const c of this.clips(track)) {
          if (c !== id && this.ev.start(c) >= at - EPS && this.ev.end(c) <= at + length + EPS) {
            this.b.destroy(c);
          }
        }
      } else {
        this.cutAt(at, [track]);
      }
      this.b.insertChild(
        track,
        id,
        this.b.getChildren(track).filter((c) => c !== id && this.ev.start(c) < at - EPS).length,
      );
      return;
    }
    if (mode === 'insert') {
      this.makeRoom(at, length, track);
    } else if (track !== null) {
      this.lift({ start: at, end: at + length }, [track]);
    }
    this.b.appendChild(track ?? this.edits.newTrack(), id);
    this.edits.startAt(id, at);
  }

  /** Move clips that were just made, with what is linked to them, to a time and to tracks of choice. Leave a track out, or give 0, for a new one. */
  arrive(
    id: Id,
    at: number,
    mode: 'insert' | 'overwrite',
    tracks: { picture?: Id | undefined; sound?: Id | undefined } = {},
  ): void {
    const all = this.linked(id);
    const sound = (c: Id): boolean => this.b.getType(c).endsWith('/audio');
    const goal = new Map(
      all.map((c) => {
        const t = sound(c) ? tracks.sound : tracks.picture;
        const kind = sound(c) ? 'audio' : 'video';
        return [
          c,
          t && this.b.isValid(t) && this.open(t) && (this.b.trackKind(t) === kind || !this.clips(t).length)
            ? t
            : null,
        ] as const;
      }),
    );
    // Out of the way first, so making room doesn't cut them.
    for (const c of all) {
      this.b.appendChild(this.edits.newTrack(), c);
      this.edits.startAt(c, at);
    }
    const lead = all.find((c) => !this.ev.isAutoTrack(goal.get(c) ?? null));
    if (mode === 'insert' && lead !== undefined) {
      this.makeRoom(at, Math.max(...all.map((c) => this.ev.duration(c))), goal.get(lead) ?? null);
      for (const c of all) {
        this.edits.startAt(c, at);
      }
    }
    for (const c of all) {
      const t = goal.get(c)!;
      if (t === null) {
        continue;
      }
      if (this.ev.isAutoTrack(t)) {
        this.put(c, at, mode, t);
        continue;
      }
      if (mode === 'overwrite') {
        this.lift({ start: at, end: at + this.ev.duration(c) }, [t]);
      }
      this.b.appendChild(t, c);
      this.edits.startAt(c, at);
    }
    this.edits.tidy();
  }

  /** Hold the picture at a time for a while, moving the rest along. Returns the held clip. */
  freeze(id: Id, at: number, length: number): Id {
    const media = this.edits.mediaOf(id);
    const start = this.ev.start(id);
    if (media === null || this.b.getType(id).endsWith('/audio')) {
      throw new EngineError('Only video can be frozen');
    }
    if (at < start - EPS || at > this.ev.end(id) + EPS) {
      throw new EngineError('That time is not inside the clip');
    }
    const local = Math.min(this.b.getDuration(id) - 0.02, Math.max(0.02, at - start));
    const right = this.b.split(id, local);
    const held = this.b.duplicate(right, false);
    const track = this.trackOf(id);
    const auto = this.ev.isAutoTrack(track);
    const when = start + local;
    const partners = this.linked(id).filter((c) => c !== id && c !== right && this.spans(c, when));
    const sound = partners.map((c) => this.b.split(c, when - this.ev.start(c)));
    this.following(when, [auto ? null : track, ...sound.map((c) => this.trackOf(c))])(length);
    const m = this.edits.mediaOf(held)!;
    this.b.setTimedKeyframes(m, 'playback/speed', [
      { time: 0, value: { type: 'Float', value: 0 }, easing: { type: 'Hold' } },
    ]);
    this.b.setMuted(m, true);
    this.b.setDuration(held, length);
    if (this.b.getTransition(held) !== null) {
      this.b.removeTransition(held);
    }
    if (auto) {
      this.b.insertChild(track!, held, this.b.getChildren(track!).indexOf(id) + 1);
    } else {
      this.b.appendChild(track ?? this.edits.page()!, held);
      this.edits.startAt(held, when);
    }
    return held;
  }

  /** Ready-made speed ramps over the whole clip. */
  ramp(id: Id, shape: 'slow-middle' | 'fast-middle' | 'ease-in' | 'ease-out' | 'pulse', amount = 0.35): void {
    const media = this.edits.mediaOf(id);
    if (media === null) {
      throw new EngineError('Only video and sound have a speed');
    }
    const d = this.b.getDuration(id);
    const slow = amount;
    const fast = 1 / amount;
    const at = (points: [number, number][]): Keyframe[] =>
      points.map(([time, value]) => ({
        time: time * d,
        value: { type: 'Float', value },
        easing: { type: 'Preset', preset: 'EaseInOut' },
      }));
    this.b.setTimedKeyframes(
      media,
      'playback/speed',
      at(
        {
          'slow-middle': [
            [0, 1.6],
            [0.3, 1.6],
            [0.45, slow],
            [0.65, slow],
            [0.8, 1.6],
          ],
          'fast-middle': [
            [0, 1],
            [0.25, 1],
            [0.4, fast],
            [0.6, fast],
            [0.75, 1],
          ],
          'ease-in': [
            [0, slow],
            [0.7, 1.5],
          ],
          'ease-out': [
            [0.3, 1.5],
            [1, slow],
          ],
          pulse: [
            [0, fast],
            [0.12, slow],
            [0.33, fast],
            [0.45, slow],
            [0.66, fast],
            [0.78, slow],
            [1, 1],
          ],
        }[shape] as [number, number][],
      ),
    );
    this.edits.refit(id);
  }

  /** Take a group apart. What a trimmed group was hiding stays hidden. Returns the clips. */
  ungroup(id: Id): Id[] {
    const start = this.ev.start(id);
    const end = this.ev.end(id);
    const kids = this.b.getChildren(id);
    this.b.ungroup(id);
    return kids.filter((c) => {
      if (this.ev.end(c) <= start + EPS || this.ev.start(c) >= end - EPS) {
        this.b.destroy(c);
        return false;
      }
      if (this.ev.start(c) < start - EPS) {
        this.edits.trimStart(this.edits.capture(c), start - this.ev.start(c));
      }
      if (this.ev.end(c) > end + EPS) {
        this.edits.trimEnd(this.edits.capture(c), end - this.ev.end(c));
      }
      return true;
    });
  }

  // --- nested sequences ---
  /** Turn clips into one clip with its own timeline inside. They keep their tracks, times and places. */
  nest(ids: Id[], name = 'Nested'): Id {
    const { b, ev } = this;
    const root = this.edits.root()!;
    const page = this.edits.page()!;
    const all = [...new Set(ids.flatMap((id) => this.linked(id)))].filter((id) => b.isValid(id));
    if (!all.length) {
      throw new EngineError('No clips were given or selected');
    }
    const starts = new Map(all.map((id) => [id, ev.start(id)] as const));
    const from = Math.min(...starts.values());
    const to = Math.max(...all.map((id) => ev.end(id)));
    const order = b.getChildren(root);
    const homes = order.filter((t) => all.some((id) => id === t || b.getParent(id) === t));
    const index = Math.max(...homes.map((t) => order.indexOf(t)));
    const g = b.create('group', true);
    const only = all.every((id) => b.getType(id).endsWith('/audio'));
    if (only) {
      b.destroy(g);
      throw new EngineError('A nested sequence needs at least one picture');
    }
    b.setName(g, name);
    b.setSize(g, b.getWidth(page), b.getHeight(page));
    b.setBool(g, 'clipped', true);
    const seat =
      homes.length === 1 &&
      b.getType(homes[0]!).endsWith('/track') &&
      (ev.isAutoTrack(homes[0]!) ||
        this.clips(homes[0]!).every(
          (c) => all.includes(c) || ev.end(c) <= from + EPS || ev.start(c) >= to - EPS,
        ))
        ? homes[0]!
        : null;
    const before =
      seat === null ? 0 : this.clips(seat).filter((c) => !all.includes(c) && ev.start(c) < from - EPS).length;
    for (const home of homes) {
      const t = b.create('track', true);
      b.setBool(
        t,
        'track/automaticallyManageBlockOffsets',
        b.getType(home).endsWith('/track') && ev.isAutoTrack(home),
      );
      if (b.getType(home).endsWith('/track')) {
        b.setName(t, b.getName(home));
      }
      const list = all
        .filter((id) => id === home || b.getParent(id) === home)
        .sort((x, y) => starts.get(x)! - starts.get(y)!);
      if (ev.isAutoTrack(t) && starts.get(list[0]!)! > from + EPS) {
        b.setBool(t, 'track/automaticallyManageBlockOffsets', false);
      }
      b.appendChild(g, t);
      for (const id of list) {
        b.appendChild(t, id);
        b.setTimeOffset(id, starts.get(id)! - from);
      }
    }
    if (seat !== null) {
      b.insertChild(seat, g, before);
    } else {
      const t = this.edits.newTrack(Math.min(index + 1, b.getChildren(root).length));
      b.appendChild(t, g);
    }
    this.edits.startAt(g, from);
    b.setDuration(g, to - from);
    this.edits.tidy();
    return g;
  }

  /** Put a nested sequence's clips back on the timeline. Its own transform, color and effects are lost. */
  unnest(id: Id): Id[] {
    const { b, ev } = this;
    if (!this.edits.isNest(id)) {
      throw new EngineError('This clip is not a nested sequence');
    }
    const start = ev.start(id);
    const end = ev.end(id);
    const root = b.getParent(id)!;
    const home = b.getType(root).endsWith('/track') ? b.getParent(root)! : root;
    const at = b.getChildren(home).indexOf(home === root ? id : root);
    const out: Id[] = [];
    b.getChildren(id).forEach((t, i) => {
      const list = b.getChildren(t).map((c) => [c, ev.start(c)] as const);
      const track = b.create('track', true);
      b.setBool(track, 'track/automaticallyManageBlockOffsets', false);
      b.setName(track, b.getName(t));
      b.insertChild(home, track, at + 1 + i);
      for (const [c, when] of list) {
        if (when >= end - EPS || when + b.getDuration(c) <= start + EPS) {
          continue;
        }
        b.appendChild(track, c);
        this.edits.startAt(c, Math.max(0, when));
        out.push(c);
        if (when < start - EPS) {
          this.edits.trimStart(this.edits.capture(c), start - when);
        }
        if (ev.end(c) > end + EPS) {
          this.edits.trimEnd(this.edits.capture(c), end - ev.end(c));
        }
      }
    });
    b.destroy(id);
    this.edits.tidy();
    return out;
  }
}
export type { Trim };
