/** Writes down what is said in the project's files, one after another, while nobody is waiting for the computer. */
import { reactive } from 'vue';
import { soundPart, wavOf } from '../../media/audio/part';
import type { MediaRef } from '../../core/schema/fields';
import type { Connected, Word } from '../../ai/providers';
import { cuesOf } from '../../scene/generation';
import type { Background } from '../../editor/api/types';
import type { Mixframe } from '../../editor/sdk';
import { projectAssets } from '../media/project-items';

export type { Background };
export interface Hearing {
  progress?: number;
  message?: string;
  error?: string;
}
/** Long files go in stretches, so that playing back never waits long and services with a size limit take them. */
const STRETCH = 240;
export class Listening {
  /** Files being heard, waiting (without progress), or that could not be heard. */
  readonly state = reactive<{
    files: Record<string, Hearing>;
    /** The one being heard. */
    now: string | null;
  }>({ files: {}, now: null });

  private readonly wanted: string[] = [];
  private readonly asked = new Set<string>();
  private abort: AbortController | null = null;
  private readonly none = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private over = false;
  constructor(
    private readonly sdk: Mixframe,
    private readonly background: Background = false,
  ) {}

  get models(): Connected[] {
    return this.sdk.providers.allowed('speech-to-text') ? this.sdk.providers.list('speech-to-text') : [];
  }

  /** The model to use: the one someone picked, or the first. */
  get model(): Connected | undefined {
    const id = (typeof this.background === 'object' ? this.background.provider : undefined) ?? this.picked;
    return this.models.find((p) => p.id === id) ?? this.models[0];
  }

  private picked: string | undefined = ((): string | undefined => {
    try {
      return localStorage.getItem('nle.transcriber') ?? undefined;
    } catch {
      return undefined;
    }
  })();

  use(id: string): void {
    this.picked = id;
    try {
      localStorage.setItem('nle.transcriber', id);
    } catch {
      /* For now, then. */
    }
    this.sdk.invalidate();
  }

  /** Nobody is billed for something they didn't ask for: in the background only a model that costs nothing, unless one was named. */
  private get quiet(): Connected | undefined {
    const m = this.model;
    if (typeof this.background === 'object' && this.background.provider) {
      return m;
    }
    return m && !m.metered ? m : this.models.find((p) => !p.metered);
  }

  /** Look for files nobody has listened to yet. Called when the project changes. */
  look(): void {
    if (this.over || !this.models.length || !(this.background || this.sdk.edits.spoken.tracks().length)) {
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.scan(), 1200);
  }

  private async scan(): Promise<void> {
    const { sdk } = this;
    const m = this.background ? this.quiet : this.model;
    if (this.over || sdk.engine.scene.get() === null) {
      return;
    }
    if (!m) {
      this.follow();
      return;
    }
    if (this.background !== true && (await m.setup?.())) {
      return;
    }
    // Without listening in the background, only sequences that show captions are kept up to date.
    this.follow();
    if (!this.background) {
      return;
    }
    const used = [...new Set(sdk.engine.scene.getPages().flatMap((p) => sdk.edits.spoken.sources(p)))];
    const rest =
      typeof this.background === 'object' && this.background.used
        ? []
        : (await projectAssets(sdk).catch(() => []))
            .filter((a) => a.meta?.kind === 'video' || a.meta?.kind === 'audio')
            .map((a) => String(a.meta!.uri));
    this.add([...used, ...rest], false);
  }

  private follow(): void {
    const { sdk } = this;
    this.add(
      sdk.edits.spoken
        .tracks()
        .filter((t) => sdk.engine.block.isVisible(t))
        .flatMap((t) => sdk.edits.spoken.sources(sdk.engine.block.getParent(t))),
      true,
    );
  }

  /** What a sequence still has to hear before its captions are complete. */
  missing(root?: number | null): string[] {
    const S = this.sdk.edits.spoken;
    return S.sources(root ?? undefined).filter(
      (u) => !S.has(u) && !this.none.has(u) && !this.state.files[u]?.error,
    );
  }

  private add(files: readonly string[], first: boolean): void {
    const S = this.sdk.edits.spoken;
    const fresh = files.filter(
      (u, i) =>
        files.indexOf(u) === i &&
        u &&
        !/^(offline|data):/.test(u) &&
        !S.has(u) &&
        !this.none.has(u) &&
        (first || !this.state.files[u]) &&
        this.state.now !== u,
    );
    if (first) {
      for (const u of files) {
        this.asked.add(u);
      }
    }
    for (const u of fresh) {
      const k = this.wanted.indexOf(u);
      if (k >= 0) {
        this.wanted.splice(k, 1);
      }
      this.state.files[u] = {};
    }
    if (first) {
      this.wanted.unshift(...fresh);
    } else {
      this.wanted.push(...fresh);
    }
    if (!this.abort && this.wanted.length) {
      void this.work();
    }
  }

  /** Listen to files now, ahead of the others. Resolves when they are done. People are asked before a download. */
  async hear(files: readonly string[] = this.missing()): Promise<void> {
    const m = this.model;
    if (!m) {
      throw new Error('No connected model can write down speech');
    }
    if (!(await this.sdk.consent.download('speech-to-text', m))) {
      throw new DOMException('Not now', 'AbortError');
    }
    for (const u of files) {
      if (this.state.files[u]?.error) {
        delete this.state.files[u];
      }
    }
    this.add(files, true);
    await new Promise<void>((ok) => {
      const look = (): void => {
        if (
          this.over ||
          files.every(
            (u) =>
              this.sdk.edits.spoken.has(u) ||
              this.none.has(u) ||
              !this.state.files[u] ||
              this.state.files[u]!.error,
          )
        ) {
          ok();
        } else {
          setTimeout(look, 150);
        }
      };
      look();
    });
    const bad = files.map((u) => this.state.files[u]?.error).find(Boolean);
    if (bad && !files.some((u) => this.sdk.edits.spoken.has(u))) {
      throw new Error(bad);
    }
  }

  /** Listen to a file again, giving up corrections. */
  async again(uri: string): Promise<void> {
    this.none.delete(uri);
    this.sdk.edits.spoken.put(uri, null);
    await this.hear([uri]);
  }

  /** Stop, and forget what was waiting. */
  stop(): void {
    this.wanted.length = 0;
    this.abort?.abort();
    this.state.files = Object.fromEntries(Object.entries(this.state.files).filter(([, f]) => f.error));
  }

  dispose(): void {
    this.over = true;
    clearTimeout(this.timer);
    this.stop();
  }

  /** Until nothing plays and nothing is exported. */
  private calm(signal: AbortSignal): Promise<void> {
    const { sdk } = this;
    return new Promise((ok, no) => {
      const look = (): void => {
        if (signal.aborted) {
          return no(signal.reason);
        }
        const p = sdk.edits.page();
        if (
          p !== null &&
          (sdk.engine.block.isPlaying(p) || sdk.ui.getGlobalStateValue('nle.source.playing', false))
        ) {
          setTimeout(look, 400);
        } else {
          ok();
        }
      };
      look();
    });
  }

  private async work(): Promise<void> {
    const { sdk } = this;
    const S = sdk.edits.spoken;
    const stop = (this.abort = new AbortController());
    try {
      for (let uri = this.wanted.shift(); uri !== undefined; uri = this.wanted.shift()) {
        const m = this.asked.has(uri) ? this.model : (this.quiet ?? this.model);
        const f = (this.state.files[uri] ??= {});
        if (!m) {
          break;
        }
        if (S.has(uri)) {
          delete this.state.files[uri];
          continue;
        }
        this.state.now = uri;
        try {
          const t = await this.file(uri, m, f, stop.signal);
          if (t.words.length) {
            S.put(uri, t);
          } else {
            this.none.add(uri);
            S.put(uri, t);
          }
          delete this.state.files[uri];
        } catch (e) {
          if (stop.signal.aborted) {
            return;
          }
          if (/no sound|part has no sound|There is no sound/i.test((e as Error).message)) {
            this.none.add(uri);
            S.put(uri, { words: [] });
            delete this.state.files[uri];
          } else {
            this.state.files[uri] = { error: (e as Error).message };
          }
        }
      }
    } finally {
      this.state.now = null;
      if (this.abort === stop) {
        this.abort = null;
      }
      if (this.wanted.length && !this.over) {
        void this.work();
      }
    }
  }

  private async file(
    uri: string,
    m: Connected,
    f: Hearing,
    signal: AbortSignal,
  ): Promise<{ words: Word[]; language?: string; model?: string }> {
    const { sdk } = this;
    const at = sdk.engine.editor.getAbsoluteURI(uri);
    const { duration } = await sdk.engine.runtime.probe(uri);
    const words: Word[] = [];
    let language = typeof this.background === 'object' ? this.background.language : undefined;
    let model: string | undefined;
    for (let from = 0; from < duration - 0.05;) {
      await this.calm(signal);
      let to = Math.min(duration, from + STRETCH);
      const part = await soundPart({ uri: at, start: from, end: to, duration } as MediaRef, { rate: 16000 });
      if (!part.buffer) {
        throw new Error('The sound could not be read here');
      }
      let { wav } = part;
      let length = part.duration;
      // Stretches end in the quietest moment of their last quarter, not in a word.
      if (to < duration - 1) {
        const x = part.buffer.getChannelData(0);
        const n = 3200;
        let best = Infinity;
        let cut = x.length;
        for (let i = Math.floor(x.length * 0.75); i + n < x.length; i += 800) {
          let s = 0;
          for (let k = i; k < i + n; k += 4) {
            s += Math.abs(x[k]!);
          }
          if (s < best) {
            best = s;
            cut = i + n / 2;
          }
        }
        wav = wavOf([x.slice(0, cut)], 16000);
        length = cut / 16000;
        to = from + length;
      }
      const job = sdk.providers.run(
        'speech-to-text',
        {
          audio: {
            uri: '',
            blob: wav,
            name: 'part.wav',
            mimeType: 'audio/wav',
            start: 0,
            end: length,
            duration: length,
          },
          ...(language ? { language } : {}),
        },
        { provider: m.id, signal, quiet: true },
      );
      const off = sdk.providers.onChange(() => {
        f.progress = (from + (job.progress ?? 0) * length) / duration;
        if (job.message) {
          f.message = job.message;
        } else {
          delete f.message;
        }
      });
      try {
        const r = await job.done;
        const d = r.data as { words?: Word[]; language?: string } | undefined;
        const own = d?.words?.length ? d.words : cuesOf(r).flatMap((c) => spreadOf(c));
        for (const w of own) {
          words.push({ ...w, start: from + w.start, end: from + w.end });
        }
        language ??= d?.language && d.language.length <= 5 ? d.language : undefined;
        model ??= r.model ?? m.id;
      } finally {
        off();
      }
      from = to;
      f.progress = from / duration;
    }
    return { words, ...(language ? { language } : {}), ...(model ? { model } : {}) };
  }
}
/** Word times where the model only gave those of a line. */
function spreadOf(c: { start: number; end: number; text: string; words?: Word[] }): Word[] {
  if (c.words?.length) {
    return c.words;
  }
  const l = c.text.split(/\s+/).filter(Boolean);
  const all = l.reduce((s, w) => s + w.length + 1.5, 0);
  let at = c.start;
  return l.map((text) => {
    const d = ((c.end - c.start) * (text.length + 1.5)) / all;
    const w = { text, start: at, end: at + d };
    at += d;
    return w;
  });
}
