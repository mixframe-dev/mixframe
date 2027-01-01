/** Voices to speak with: the ones that come along, the ones a model has, and the ones people make. */
import { reactive } from 'vue';
import { soundPart, soundParts } from '../../media/audio/part';
import type { MediaRef } from '../../core/schema/fields';
import type { Connected, Providers, VoiceOption } from '../providers';
import { clipOf, VOICES } from './library';

export interface Voice extends VoiceOption {
  /** Someone added it here. */
  mine?: boolean;
}
/** A voice someone made, with the recording it copies. */
export interface SavedVoice {
  id: string;
  name: string;
  language?: string;
  createdAt: string;
  sample: Blob;
}
/** Where people's own voices live. The default is this browser; use yours to share them within a team. */
export interface VoiceStore {
  list(): Promise<SavedVoice[]>;
  save(voice: SavedVoice): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface VoicesOptions {
  store?: VoiceStore;
  /** The voices that come with the editor. Default true. */
  library?: boolean;
  /** Let people add voices from recordings, and copy a voice from the timeline. Default true. */
  cloning?: boolean;
}

const ask = <T>(mode: IDBTransactionMode, go: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
  new Promise((ok, no) => {
    const open = indexedDB.open('nle-voices', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('voices', { keyPath: 'id' });
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const t = db.transaction('voices', mode);
      const r = go(t.objectStore('voices'));
      t.oncomplete = () => {
        db.close();
        ok(r.result);
      };
      t.onerror = t.onabort = () => {
        db.close();
        no(t.error);
      };
    };
  });
type Row = Omit<SavedVoice, 'sample'> & { bytes: ArrayBuffer; type: string };
export const browserVoices = (): VoiceStore => ({
  list: async () =>
    (await ask<Row[]>('readonly', (s) => s.getAll())).map(({ bytes, type, ...v }) => ({
      ...v,
      sample: new Blob([bytes], { type }),
    })),
  save: async ({ sample, ...v }) => {
    const bytes = await sample.arrayBuffer();
    await ask('readwrite', (s) => s.put({ ...v, bytes, type: sample.type } satisfies Row));
  },
  remove: async (id) => {
    await ask('readwrite', (s) => s.delete(id));
  },
});

export class Voices {
  readonly state = reactive({ mine: [] as SavedVoice[], ready: false, playing: null as string | null });
  private readonly store: VoiceStore;
  private audio: HTMLAudioElement | null = null;
  private loading: Promise<void> | null = null;
  private url = '';
  private turn = 0;
  constructor(
    private readonly providers: Providers,
    readonly options: VoicesOptions = {},
  ) {
    this.store = options.store ?? browserVoices();
  }

  get cloning(): boolean {
    return this.options.cloning !== false;
  }

  load(): Promise<void> {
    return (this.loading ??= this.store
      .list()
      .then(
        (l) => {
          this.state.mine = l.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        },
        () => {},
      )
      .then(() => {
        this.state.ready = true;
      }));
  }

  /** What a model can sound like, own voices first. */
  async for(p: Connected): Promise<Voice[]> {
    await this.load();
    const own = typeof p.voices === 'function' ? await p.voices() : (p.voices ?? []);
    const copies = !!p.clones;
    const has = new Set(own.map((v) => v.id));
    return [
      ...(copies && this.cloning
        ? this.state.mine.map((v): Voice => ({
            id: v.id,
            name: v.name,
            mine: true,
            ...(v.language ? { language: v.language } : {}),
          }))
        : []),
      ...own,
      ...(copies && this.options.library !== false
        ? VOICES.filter((v) => !has.has(v.id)).map(({ zonos: _, ...v }) => v)
        : []),
    ];
  }

  name(id: string | undefined): string | undefined {
    return this.state.mine.find((v) => v.id === id)?.name ?? VOICES.find((v) => v.id === id)?.name;
  }

  /** The recording behind a voice, when there is one here. */
  async sample(id: string): Promise<Blob | null> {
    await this.load();
    const mine = this.state.mine.find((v) => v.id === id);
    return mine ? mine.sample : VOICES.some((v) => v.id === id) ? clipOf(id) : null;
  }

  /** Saves a voice from a recording, or from stretches of clips. Only with the speaker's permission. */
  async add(o: {
    name: string;
    from: Blob | MediaRef | MediaRef[];
    language?: string;
    /** The speaker agreed to this. */
    consent: true;
  }): Promise<SavedVoice> {
    if (!this.cloning) {
      throw new Error('Making voices is switched off here');
    }
    if (o.consent !== true) {
      throw new Error('The speaker has to agree first');
    }
    if (!o.name.trim()) {
      throw new Error('Give the voice a name');
    }
    const list = o.from instanceof Blob ? [{ uri: '', blob: o.from }] : [o.from].flat();
    const part = await soundParts(list, { max: 30, tidy: true });
    if (part.duration < 2) {
      throw new Error('That is too short to learn a voice from. Use 5 seconds or more of clear speech');
    }
    const v: SavedVoice = {
      id: `mine-${crypto.randomUUID()}`,
      name: o.name.trim(),
      createdAt: new Date().toISOString(),
      sample: part.wav,
      ...(o.language ? { language: o.language } : {}),
    };
    await this.store.save(v);
    await this.load();
    this.state.mine = [v, ...this.state.mine];
    return v;
  }

  async rename(id: string, name: string): Promise<void> {
    const v = this.state.mine.find((x) => x.id === id);
    if (!v || !name.trim()) {
      return;
    }
    const next = { ...v, name: name.trim() };
    await this.store.save(next);
    this.state.mine = this.state.mine.map((x) => (x.id === id ? next : x));
  }

  async remove(id: string): Promise<void> {
    await this.store.remove(id);
    this.state.mine = this.state.mine.filter((v) => v.id !== id);
    if (this.state.playing === id) {
      this.stop();
    }
  }

  stop(): void {
    this.turn++;
    this.audio?.pause();
    this.audio = null;
    this.state.playing = null;
    if (this.url) {
      URL.revokeObjectURL(this.url);
    }
    this.url = '';
  }

  /** Plays a voice, or stops it if it was the one playing. */
  async play(v: Voice | { id: string; from: MediaRef | MediaRef[] }): Promise<void> {
    const again = this.state.playing === v.id;
    this.stop();
    if (again) {
      return;
    }
    const turn = this.turn;
    this.state.playing = v.id;
    try {
      const b = 'from' in v ? (await soundParts([v.from].flat(), { max: 30 })).wav : await this.sample(v.id);
      const src = b ? (this.url = URL.createObjectURL(b)) : 'preview' in v ? v.preview : undefined;
      if (turn !== this.turn) {
        return;
      }
      if (!src) {
        throw new Error('This voice has no preview');
      }
      const a = (this.audio = new Audio(src));
      a.onended = () => {
        if (this.audio === a) {
          this.stop();
        }
      };
      await a.play();
    } catch (e) {
      if (turn === this.turn) {
        this.stop();
      }
      if ((e as Error).name !== 'AbortError') {
        throw e;
      }
    }
  }

  /** Just before a model speaks: a voice it doesn't know by name becomes a recording to copy. */
  async prepare(
    type: string,
    p: Connected,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (type !== 'text-to-speech' || typeof input.voice !== 'string' || !input.voice || input.sample) {
      return input;
    }
    const own = typeof p.voices === 'function' ? await p.voices() : (p.voices ?? []);
    if (own.some((v) => v.id === input.voice)) {
      return input;
    }
    const blob = await this.sample(input.voice);
    if (!blob) {
      if (input.voice.startsWith('mine-')) {
        throw new Error('This voice was deleted, or belongs to another browser');
      }
      return input;
    }
    if (!p.clones) {
      throw new Error('This model can’t copy a voice. Choose one of its own');
    }
    return {
      ...input,
      voice: undefined,
      sample: {
        uri: '',
        blob,
        mimeType: blob.type,
        name: this.name(input.voice) ?? 'Voice',
      } satisfies MediaRef,
    };
  }
}
export { soundPart };
