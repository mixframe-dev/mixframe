/** Makes light copies of footage that is hard to cut, one at a time and only while nothing plays. They stay on this device, so a film from an address is ready the next time. */
import { canMakeLight, isHeavy, makeLight } from '../../media/video/light-copies';
import type { Mixframe } from '../../editor/sdk';

export interface CopyWork {
  uri: string;
  name: string;
  part: number;
}
const DAY = 864e5;
const PREFIX = 'nle-light-';
async function shelf(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const d = await navigator.storage.getDirectory();
    return typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype
      ? d
      : null;
  } catch {
    return null;
  }
}
async function nameOf(uri: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uri)));
  return `${PREFIX}${/^blob:/.test(uri) ? 's' : 'k'}-${[...h.subarray(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}
/** Copies of files that only lived in one visit go after a day, the others after two weeks. */
async function tidy(d: FileSystemDirectoryHandle): Promise<void> {
  for await (const [name, h] of (
    d as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }
  ).entries()) {
    if (name.startsWith(PREFIX)) {
      try {
        const f = await h.getFile();
        const age = Date.now() - f.lastModified;
        if (age > (name.startsWith(`${PREFIX}s`) ? 1 : 14) * DAY || !f.size) {
          await d.removeEntry(name);
        }
      } catch {
        /* Another tab is using it. */
      }
    }
  }
}
export class Copies {
  /** What is being made right now. */
  now: CopyWork | null = null;
  private queue: { uri: string; name: string }[] = [];
  private seen = new Set<string>();
  private busy = false;
  private stop = new AbortController();
  private place: Promise<FileSystemDirectoryHandle | null> | null = null;
  private current: AbortController | null = null;
  private waiting: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly sdk: Mixframe) {}
  private get on(): boolean {
    return this.sdk.config.lightCopies !== false && !this.sdk.config.media && canMakeLight();
  }

  /** Look at a film, and make a copy when it needs one. */
  add(uri: string, name: string): void {
    if (
      !this.on ||
      !uri ||
      this.seen.has(uri) ||
      /^(offline|data):/.test(uri) ||
      this.sdk.engine.runtime.proxies.has(uri)
    ) {
      return;
    }
    this.seen.add(uri);
    this.queue.push({ uri, name });
    void this.run();
  }

  /** Look through the footage of the open project. */
  scan(): void {
    if (!this.on) {
      return;
    }
    clearTimeout(this.waiting);
    this.waiting = setTimeout(() => {
      const { engine } = this.sdk;
      const { media } = this.sdk.edits.interchange;
      for (const b of engine.store.all()) {
        const uri =
          b.type === 'fill/video' ? (b.props['fill/video/fileURI'] as string | undefined) : undefined;
        if (uri && !this.seen.has(uri)) {
          this.add(
            uri,
            media.record(uri).name ?? decodeURIComponent(uri.split(/[?#]/)[0]!.split('/').pop() ?? ''),
          );
        }
      }
    }, 1200);
  }

  /** Leave the film that is being worked on as it is. */
  skip(): void {
    this.current?.abort();
  }

  dispose(): void {
    clearTimeout(this.waiting);
    this.queue = [];
    this.stop.abort();
    this.current?.abort();
  }

  private playing(): boolean {
    const { engine } = this.sdk;
    const p = engine.scene.getCurrentPage();
    return p !== null && engine.runtime.isPlaying(p);
  }

  private async rest(): Promise<void> {
    while (this.playing() && !this.current?.signal.aborted && !this.stop.signal.aborted) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  private async run(): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    try {
      for (let job; (job = this.queue.shift()) && !this.stop.signal.aborted;) {
        try {
          await this.make(job);
        } catch (e) {
          if (!this.current?.signal.aborted) {
            console.warn(`No light copy of ${job.name} was made, so the original plays`, e);
          }
        } finally {
          this.now = null;
          this.current = null;
          this.sdk.invalidate();
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async make({ uri, name }: { uri: string; name: string }): Promise<void> {
    const { sdk } = this;
    const { runtime, editor } = sdk.engine;
    const full = editor.getAbsoluteURI(uri);
    const mine = (this.current = new AbortController());
    const dir = await (this.place ??= shelf().then(async (d) => {
      if (d) {
        await tidy(d).catch(() => {});
      }
      return d;
    }));
    const file = await nameOf(uri.startsWith('project:') ? uri : full);
    const put = async (copy: Blob): Promise<void> => {
      await this.rest();
      if (!this.stop.signal.aborted) {
        runtime.setProxy(uri, URL.createObjectURL(copy));
      }
    };
    const old = await dir
      ?.getFileHandle(file)
      .then((h) => h.getFile())
      .catch(() => null);
    if (old?.size) {
      await put(old);
      return;
    }
    if (!(await isHeavy(full)) || mine.signal.aborted || this.stop.signal.aborted) {
      return;
    }
    this.now = { uri, name, part: 0 };
    sdk.invalidate();
    let told = 0;
    const o = {
      signal: mine.signal,
      rest: () => this.rest(),
      onProgress: (part: number) => {
        if (this.now && Date.now() - told > 250) {
          told = Date.now();
          this.now = { ...this.now, part };
          sdk.invalidate();
        }
      },
    };
    let copy: Blob;
    try {
      copy = await makeLight(full, {
        ...o,
        to: (await dir?.getFileHandle(file, { create: true }).catch(() => null)) ?? null,
      });
    } catch (e) {
      await dir?.removeEntry(file).catch(() => {});
      if (mine.signal.aborted || !dir) {
        throw e;
      }
      /* The disk may be full, or closed to this page. */ copy = await makeLight(full, o);
    }
    await put(copy);
  }
}
