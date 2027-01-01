/** Dialogue on the timeline: a new line in someone's voice, different words in a line that is there, and captions read out loud. */
import { reactive } from 'vue';
import { LoudnessMeter } from '../../media/audio/loudness';
import { soundPart, soundParts } from '../../media/audio/part';
import type { DesignBlockId } from '../../scene/document/types';
import type { MediaRef } from '../../core/schema/fields';
import { ProviderError } from '../../core/http';
import type { Connected, Word } from '../../ai/providers';
import type { Mixframe } from '../../editor/sdk';

type Id = DesignBlockId;
/** Where a new line goes. `over` puts it where the old one starts and mutes that. */
export type Where = 'playhead' | 'after' | 'over';
export interface SayOptions {
  text: string;
  /** Whose voice to copy. Default: the selection. */
  clips?: Id[];
  /** A voice by id instead. */
  voice?: string;
  where?: Where;
  at?: number;
  provider?: string;
  directions?: string;
  language?: string;
  signal?: AbortSignal;
}

export class Dialogue {
  readonly state = reactive({
    open: null as { mode: 'say' | 'edit'; clips: Id[] } | null,
    voices: null as {
      type: 'text-to-speech';
      provider: string;
      value?: string | undefined;
      from?: Id[];
      pick?: ((id: string) => void) | undefined;
    } | null,
  });

  constructor(private readonly sdk: Mixframe) {}
  /** Models that can copy a voice, and models that can change words. */
  get speakers(): Connected[] {
    return this.sdk.providers.allowed('text-to-speech') ? this.sdk.providers.list('text-to-speech') : [];
  }

  get copiers(): Connected[] {
    return this.sdk.voices.cloning ? this.speakers.filter((p) => p.clones) : [];
  }

  get editors(): Connected[] {
    return this.sdk.voices.cloning && this.sdk.providers.allowed('speech-edit')
      ? this.sdk.providers.list('speech-edit')
      : [];
  }

  /** The clips that can be heard: a picture's own sound clip rather than the picture. */
  heard(ids: readonly Id[] = this.sdk.engine.block.findAllSelected()): Id[] {
    const { generator, edits: E } = this.sdk;
    const B = this.sdk.engine.block;
    const sound = (c: Id): boolean => {
      const k = generator.kind(c);
      const m = E.mediaOf(c);
      return k === 'audio' || (k === 'video' && m !== null && !B.isMuted(m));
    };
    return [
      ...new Set(
        ids
          .filter((c) => B.isValid(c))
          .map((c) => (sound(c) ? c : E.cuts.linked(c).find(sound)))
          .filter((c): c is Id => c !== undefined),
      ),
    ].sort((a, b) => this.start(a) - this.start(b));
  }

  private start(c: Id): number {
    return this.sdk.engine.runtime.evaluator.start(c);
  }

  private end(c: Id): number {
    return this.sdk.engine.runtime.evaluator.end(c);
  }

  show(mode: 'say' | 'edit', clips = this.heard()): void {
    this.state.open = { mode, clips };
  }

  /** What to learn a voice from: the clip, or the part of a long one that someone marked or is looking at. */
  part(c: Id): { ref: MediaRef; of: 'clip' | 'range' | 'playhead' } | null {
    const ref = this.sdk.generator.mediaOf(c);
    const m = this.sdk.edits.mediaOf(c);
    if (!ref || m === null) {
      return null;
    }
    const start = this.start(c);
    const end = this.end(c);
    const r = this.sdk.edits.cuts.range;
    const now = this.sdk.edits.now();
    const cut = (a: number, z: number, of: 'range' | 'playhead') => {
      const s = this.sdk.engine.runtime.evaluator.sourceRange(m, a - start, z - start);
      return { ref: { ...ref, start: s.from, end: s.to }, of };
    };
    if (end - start <= 30) {
      return { ref, of: 'clip' };
    }
    if (r) {
      const a = Math.max(start, r.start);
      const z = Math.min(end, r.end);
      if (z - a > 0.5) {
        return cut(a, Math.min(z, a + 30), 'range');
      }
    }
    const at = now >= start && now <= end ? now : start;
    const a = Math.max(start, Math.min(at - 6, end - 12));
    return cut(a, Math.min(end, a + 12), 'playhead');
  }

  private refs(clips: readonly Id[]): MediaRef[] {
    return clips.map((c) => this.part(c)?.ref).filter((m): m is MediaRef => m !== undefined);
  }

  seconds(clips: readonly Id[]): number {
    return this.refs(clips).reduce((n, m) => n + (m.end ?? 0) - (m.start ?? 0), 0);
  }

  play(clips: readonly Id[]): Promise<void> {
    return this.sdk.voices.play({ id: `clips-${clips.join()}`, from: this.refs(clips) });
  }

  /** One stretch of a file when that is enough, so the line can be made again later; several joined when it is not. */
  private async sample(clips: readonly Id[]): Promise<MediaRef> {
    const refs = this.refs(clips);
    const long = (m: MediaRef): number => (m.end ?? 0) - (m.start ?? 0);
    if (!refs.length) {
      throw new Error('Select a clip with speech first');
    }
    const best = refs.reduce((a, b) => (long(b) > long(a) ? b : a));
    if (refs.length === 1 || long(best) >= 5) {
      return best;
    }
    const { wav, duration } = await soundParts(refs, { max: 30 });
    return {
      uri: URL.createObjectURL(wav),
      blob: wav,
      mimeType: 'audio/wav',
      name: 'Voice',
      start: 0,
      end: duration,
      duration,
    };
  }

  /** Whether someone said, in this project, that the people speaking agreed to have their voices copied. */
  get allowed(): boolean {
    return this.sdk.consent.voices;
  }

  allow(): void {
    this.sdk.consent.allowVoices();
  }

  private pick(list: Connected[], id: string | undefined, none: string): Connected {
    const p = id === undefined ? list[0] : list.find((x) => x.id === id);
    if (!p) {
      throw new ProviderError(none);
    }
    return p;
  }

  /** Speaks a line and puts it on the timeline. Returns the clip once it is there. */
  async say(o: SayOptions): Promise<Id> {
    const { sdk } = this;
    const { block: B, editor } = sdk.engine;
    const E = sdk.edits;
    const clips = o.clips ? this.heard(o.clips) : o.voice !== undefined ? [] : this.heard();
    const copy = o.voice === undefined;
    if (!o.text.trim()) {
      throw new Error('Write what should be said');
    }
    const p = copy
      ? this.pick(this.copiers, o.provider, 'No connected model can copy a voice')
      : this.pick(this.speakers, o.provider, 'No speech model is connected');
    if (copy) {
      this.sdk.consent.needVoices();
    }
    if (!(await this.sdk.consent.download('text-to-speech', p))) {
      throw new DOMException('Not now', 'AbortError');
    }
    const where = o.where ?? 'playhead';
    const first = clips[0];
    const at =
      o.at ??
      (where === 'playhead' || first === undefined
        ? E.now()
        : where === 'after'
          ? Math.max(...clips.map((c) => this.end(c)))
          : this.start(first));
    const schema = sdk.providers.inputs('text-to-speech', p.id);
    const from = copy ? await this.sample(clips) : null;
    const guess = Math.max(1, o.text.split(/\s+/).length / 2.4);
    const row = this.row('ADR', at, guess);
    const g = await sdk.generator.start(
      'text-to-speech',
      {
        text: o.text.trim(),
        ...(from ? { sample: from } : o.voice ? { voice: o.voice } : {}),
        ...(o.directions && schema.directions ? { directions: o.directions } : {}),
        ...(o.language && schema.language ? { language: o.language } : {}),
      },
      {
        provider: p.id,
        at,
        ...(row !== undefined ? { track: row } : {}),
        ...(o.signal ? { signal: o.signal } : {}),
      },
    );
    this.named(g.clip, 'ADR');
    const {
      clips: [made],
    } = await g.done;
    if (made === undefined) {
      throw new DOMException('Removed', 'AbortError');
    }
    this.named(made, 'ADR');
    if (where === 'over') {
      for (const c of clips) {
        const m = B.isValid(c) ? E.mediaOf(c) : null;
        if (m !== null) {
          B.setMuted(m, true);
        }
      }
    }
    if (first !== undefined) {
      await this.match(made, first).catch(() => {});
    }
    editor.addUndoStep();
    return made;
  }

  /** Says something else in place of some of the words, and leaves the rest of the recording alone. */
  async edit(o: {
    clip?: Id;
    original: string;
    text: string;
    provider?: string;
    language?: string;
    signal?: AbortSignal;
  }): Promise<Id> {
    const [clip] = this.heard(o.clip === undefined ? undefined : [o.clip]);
    if (clip === undefined) {
      throw new Error('Select a clip with speech first');
    }
    if (!o.original.trim() || !o.text.trim()) {
      throw new Error('Write what is said now, and what it should say');
    }
    if (o.original.trim() === o.text.trim()) {
      throw new Error('Nothing is different yet');
    }
    const p = this.pick(this.editors, o.provider, 'No connected model can change words');
    this.sdk.consent.needVoices();
    if (!(await this.sdk.consent.download('speech-edit', p))) {
      throw new DOMException('Not now', 'AbortError');
    }
    const g = await this.sdk.generator.start(
      'speech-edit',
      {
        audio: String(clip),
        original: o.original.trim(),
        text: o.text.trim(),
        ...(o.language ? { language: o.language } : {}),
      },
      { provider: p.id, ...(o.signal ? { signal: o.signal } : {}) },
    );
    const {
      clips: [made],
    } = await g.done;
    return made ?? clip;
  }

  /** What a clip says, from its captions. */
  words(clip: Id): string {
    const { block: B } = this.sdk.engine;
    const a = this.start(clip);
    const z = this.end(clip);
    return B.findByKind('caption')
      .filter((c) => {
        const at = this.start(c);
        const end = this.end(c);
        return Math.min(end, z) - Math.max(at, a) > (end - at) / 2;
      })
      .sort((x, y) => this.start(x) - this.start(y))
      .map((c) => B.getString(c, 'text/text'))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  get listens(): boolean {
    return this.sdk.providers.list('speech-to-text').length > 0;
  }

  /** What a clip says, by listening to it. */
  async listen(clip: Id, signal?: AbortSignal): Promise<string> {
    const g = await this.sdk.generator.start(
      'speech-to-text',
      { audio: String(clip) },
      { place: 'none', ...(signal ? { signal } : {}) },
    );
    const { result } = await g.done;
    const d = result.data as { words?: Word[]; segments?: { text: string }[] } | undefined;
    return (result.text ?? (d?.words ?? d?.segments ?? []).map((w) => w.text.trim()).join(' ')).trim();
  }

  /** Reads the captions out loud, each at its own moment. */
  async narrate(o: { voice: string; provider?: string; track?: Id; signal?: AbortSignal }): Promise<Id[]> {
    const { sdk } = this;
    const { block: B, editor } = sdk.engine;
    const track = o.track ?? sdk.edits.captions.tracks()[0];
    const p = this.pick(this.speakers, o.provider, 'No speech model is connected');
    if (track === undefined) {
      throw new Error('There are no captions yet');
    }
    if (!(await this.sdk.consent.download('text-to-speech', p))) {
      return [];
    }
    const list = B.getChildren(track)
      .filter((c) => B.getString(c, 'text/text').trim())
      .sort((a, b) => this.start(a) - this.start(b));
    const made: Id[] = [];
    const abort = new AbortController();
    const note = sdk.ui.showNotification({
      type: 'loading',
      message: 'Reading the captions',
      duration: 'infinite',
      action: { label: 'Stop', onClick: () => abort.abort() },
    });
    o.signal?.addEventListener('abort', () => abort.abort());
    try {
      for (const [i, c] of list.entries()) {
        if (abort.signal.aborted) {
          break;
        }
        if (!B.isValid(c)) {
          continue;
        }
        sdk.ui.updateNotification(note, { message: `Reading the captions, ${i + 1} of ${list.length}` });
        const at = this.start(c);
        const next = list[i + 1];
        const room = next !== undefined && B.isValid(next) ? this.start(next) - at : Infinity;
        const row = this.row('Narration', at, 0.2);
        const g = await sdk.generator.start(
          'text-to-speech',
          { text: B.getString(c, 'text/text'), voice: o.voice },
          { provider: p.id, at, signal: abort.signal, ...(row !== undefined ? { track: row } : {}) },
        );
        const {
          clips: [clip],
        } = await g.done;
        if (clip === undefined) {
          continue;
        }
        // A little faster when it doesn't fit before the next one. More than that would sound rushed, so the rest overlaps.
        const over = B.getDuration(clip) / room;
        if (over > 1.01) {
          await sdk.commands.run('clip.retime', {
            clips: [clip],
            speed: Math.min(1.3, over),
            keepPitch: true,
          });
        }
        this.named(clip, 'Narration');
        made.push(clip);
        editor.addUndoStep();
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        throw e;
      }
    } finally {
      sdk.ui.dismissNotification(note);
    }
    return made;
  }

  private row(name: string, at: number, length: number): Id | undefined {
    const E = this.sdk.edits;
    const { block: B } = this.sdk.engine;
    const root = E.root();
    return root === null
      ? undefined
      : B.getChildren(root).find(
          (t) => B.getType(t).endsWith('/track') && B.getName(t) === name && E.free(t, at, at + length, -1),
        );
  }

  private named(clip: Id | null, name: string): void {
    const { block: B } = this.sdk.engine;
    const t = clip !== null && B.isValid(clip) ? B.getParent(clip) : null;
    if (t !== null && !B.getName(t)) {
      B.setName(t, name);
      B.setEnum(t, 'track/role', 'Dialogue');
    }
  }

  /** As loud as the line it goes with. */
  private async match(made: Id, like: Id): Promise<void> {
    const { edits: E } = this.sdk;
    const { block: B, asset } = this.sdk.engine;
    const [a, b] = this.refs([made, like]);
    if (!a || !b) {
      return;
    }
    const loud = async (m: MediaRef): Promise<number> => {
      const { buffer } = await soundPart(m, { max: 30, rate: 48000 });
      const meter = new LoudnessMeter(48000);
      meter.push([buffer!.getChannelData(0)]);
      return meter.result().integrated;
    };
    const [x, y] = await Promise.all([loud(a), loud(b)]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !B.isValid(made) || !B.isValid(like)) {
      return;
    }
    const m = E.mediaOf(like)!;
    const by = Math.max(-12, Math.min(12, y - x + B.getFloat(m, 'sound/gain')));
    asset.setAny(E.mediaOf(made)!, 'sound/gain', Math.round(by * 10) / 10);
    B.setVolume(E.mediaOf(made)!, B.getVolume(m));
  }
}
