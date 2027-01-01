/** A copy of unsaved work in this browser, for crashes and failed saves. */
const open = (): Promise<IDBDatabase> =>
  new Promise((ok, no) => {
    const r = indexedDB.open('mixframe', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('drafts');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const db = await open();
    try {
      return await new Promise((ok, no) => {
        const r = f(db.transaction('drafts', mode).objectStore('drafts'));
        r.onsuccess = () => ok(r.result ?? null);
        r.onerror = () => no(r.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}
export interface Draft {
  scene: string;
  name: string;
  at: number;
  version?: string;
}
export const drafts = {
  get: (id: string) => run<Draft>('readonly', (s) => s.get(id)),
  put: (id: string, d: Draft) => run('readwrite', (s) => s.put(d, id)),
  drop: (id: string) => run('readwrite', (s) => s.delete(id)),
};
