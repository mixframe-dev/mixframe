/** Where a media file is read from. An address that holds the file itself is unpacked here: many pages forbid fetching one. */
import { BlobSource, type Source, UrlSource } from 'mediabunny';

const kept = new Map<string, Blob>();
export function unpack(uri: string): Blob {
  const old = kept.get(uri);
  if (old) {
    return old;
  }
  const comma = uri.indexOf(',');
  const head = uri.slice(5, comma);
  const body = decodeURIComponent(uri.slice(comma + 1));
  const text = /;base64$/i.test(head) ? atob(body) : null;
  const blob = new Blob([text === null ? body : Uint8Array.from(text, (c) => c.charCodeAt(0))], {
    type: head.replace(/;base64$/i, ''),
  });
  if (kept.size > 16) {
    kept.delete(kept.keys().next().value!);
  }
  kept.set(uri, blob);
  return blob;
}
export const sourceOf = (uri: string | URL, maxCacheSize = 16 * 1024 * 1024): Source =>
  String(uri).startsWith('data:')
    ? new BlobSource(unpack(String(uri)))
    : new UrlSource(uri, { maxCacheSize });
