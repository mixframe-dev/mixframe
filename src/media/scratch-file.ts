/** Room on the disk for films that are too large to hold in memory. The browser gives every page a private folder; files there open like any other. */
const PREFIX = 'nle-export-';
const DAY = 864e5;
/** Above this many bytes a film goes to the disk while it is made. */
export const LARGE = 256 * 1024 * 1024;
type Entries = { entries(): AsyncIterable<[string, FileSystemFileHandle]> };
export interface Scratch {
  stream: FileSystemWritableFileStream;
  /** The finished film. It is read from the disk as it is needed. */
  file(type: string): Promise<Blob>;
  drop(): Promise<void>;
}
/** A new file, or null where the browser has no such folder. Files from earlier days are cleared away first. */
export async function scratch(): Promise<Scratch | null> {
  try {
    const dir = await navigator.storage.getDirectory();
    for await (const [name, h] of (dir as unknown as Entries).entries()) {
      if (name.startsWith(PREFIX)) {
        try {
          if (Date.now() - (await h.getFile()).lastModified > DAY) {
            await dir.removeEntry(name);
          }
        } catch {
          /* Another tab is using it. */
        }
      }
    }
    const name = `${PREFIX}${crypto.randomUUID()}`;
    const handle = await dir.getFileHandle(name, { create: true });
    return {
      stream: await handle.createWritable(),
      async file(type) {
        return (await handle.getFile()).slice(0, undefined, type);
      },
      async drop() {
        await dir.removeEntry(name).catch(() => {});
      },
    };
  } catch {
    return null;
  }
}
