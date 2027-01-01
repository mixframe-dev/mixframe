/** Where a media file is read from. An address that holds the file itself is unpacked here: many pages forbid fetching one. */
export { sourceOf, unpack } from './source';

const reached = new Map<string, Promise<string>>();
/** Above this many bytes a file is never read whole. */
const WHOLE = 1.5e9;
/** An address that can be read from any place in the file. Most servers send just the part that is asked for. Where one sends everything each time, the file is fetched once and kept, or every jump in the film would start over from its beginning. */
export function reach(uri: string): Promise<string> {
  if (!/^https?:/.test(uri)) {
    return Promise.resolve(uri);
  }
  let at = reached.get(uri);
  if (!at) {
    reached.set(
      uri,
      (at = (async () => {
        const stop = new AbortController();
        try {
          const r = await fetch(uri, { headers: { range: 'bytes=0-0' }, signal: stop.signal });
          if (r.status !== 200 || Number(r.headers.get('content-length') ?? 0) > WHOLE) {
            stop.abort();
            return uri;
          }
          return URL.createObjectURL(await r.blob());
        } catch {
          reached.delete(uri);
          return uri;
        }
      })()),
    );
  }
  return at;
}
