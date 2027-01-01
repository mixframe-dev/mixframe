/** What was painted, cut out or unpacked in this visit lives in memory only. A saved scene names a file in its place. */
import type { Storage } from '../../storage/storage';

const LOOSE = /blob:[^"'\\\s]+/g;
const ENDINGS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'text/plain': 'cube',
  'application/json': 'json',
};

export class Lasting {
  private readonly kept = new Map<string, string>();
  private from: Storage | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly storage: () => Storage | null) {}

  /** The scene with addresses that go on working. Files are written once, and one that is out of use makes room for the next. */
  of(scene: string): Promise<string> {
    const next = this.queue.catch(() => {}).then(() => this.settle(scene));
    this.queue = next;
    return next;
  }

  private async settle(scene: string): Promise<string> {
    const storage = this.storage();
    if (storage !== this.from) {
      this.kept.clear();
      this.from = storage;
    }
    const loose = new Set(scene.match(LOOSE));
    if (!storage || !loose.size) {
      return scene;
    }
    const free = [...this.kept].filter(([uri]) => !loose.has(uri));
    for (const uri of loose) {
      if (this.kept.has(uri)) {
        continue;
      }
      const blob = await fetch(uri).then(
        (r) => r.blob(),
        () => null,
      );
      if (!blob) {
        continue;
      }
      const type = blob.type.split(';')[0]!;
      const ending = ENDINGS[type] ?? type.split('/')[1] ?? 'bin';
      const at = free.findIndex(([, name]) => name.endsWith(`.${ending}`));
      const [old] = at < 0 ? [] : free.splice(at, 1);
      const file = new File([blob], `made.${ending}`, { type });
      const { uri: there } = await storage.upload(file, {
        signal: new AbortController().signal,
        progress: () => {},
        kind: type.split('/')[0]!,
        ...(old ? { over: old[1] } : {}),
      });
      if (old) {
        this.kept.delete(old[0]);
      }
      this.kept.set(uri, there);
    }
    return scene.replace(LOOSE, (uri) => this.kept.get(uri) ?? uri);
  }
}
