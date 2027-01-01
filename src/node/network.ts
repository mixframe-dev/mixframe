/** `fetch` for Node with limits on what may be reached, for scenes that come from other people. */
import { lookup as resolveName } from 'node:dns';
import { openAsBlob } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

export interface Reach {
  /** Files that `file:` addresses may read: all of them, none, or those in a folder. Default all. */
  files?: boolean | string;
  /** Refuse private addresses, so that a scene can't reach into your network, except for these hosts. */
  publicOnly?: { except: readonly string[] };
}

/** Addresses inside a network rather than on the internet. */
export function isPrivate(ip: string): boolean {
  const v4 = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/i.exec(ip);
  if (v4) {
    const [a, b, c] = v4.slice(1).map(Number) as [number, number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && (b === 168 || (b === 0 && c < 3))) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const x = ip.toLowerCase();
  return (
    !/^[23]/.test(x) ||
    x.startsWith('2001:db8') ||
    x.startsWith('2002:') ||
    x.startsWith('2001:0:') ||
    x.startsWith('2001::')
  );
}

const REDIRECTS = [301, 302, 303, 307, 308];
/** The address that is checked is the one that is connected to, so a name can't change in between. */
function get(url: URL, headers: Headers, signal: AbortSignal | null, allowed: ReadonlySet<string>) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const refuse = (): Error =>
    new TypeError(`${host} is a private address, which this renderer does not read`);
  if (isIP(host) && isPrivate(host) && !allowed.has(host)) {
    return Promise.reject(refuse());
  }
  const lookup: LookupFunction = (name, options, done) =>
    resolveName(name, { ...options, all: true }, (error, addresses) => {
      if (error) {
        done(error, '', 4);
        return;
      }
      if (!addresses.length || (!allowed.has(name) && addresses.some((a) => isPrivate(a.address)))) {
        done(refuse(), '', 4);
        return;
      }
      if (options.all) {
        done(null, addresses);
      } else {
        done(null, addresses[0]!.address, addresses[0]!.family);
      }
    });
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<IncomingMessage>((resolve, reject) => {
    request(url, { headers: Object.fromEntries(headers), lookup, ...(signal ? { signal } : {}) }, resolve)
      .on('error', reject)
      .end();
  });
}
async function guarded(
  input: URL,
  headers: Headers,
  signal: AbortSignal | null,
  allowed: ReadonlySet<string>,
) {
  let url = input;
  for (let hops = 0; hops < 6; hops++) {
    if (!/^https?:$/.test(url.protocol)) {
      throw new TypeError(`This renderer does not read ${url.protocol} addresses`);
    }
    const response = await get(url, headers, signal, allowed);
    const status = response.statusCode ?? 500;
    if (REDIRECTS.includes(status) && response.headers.location) {
      response.resume();
      url = new URL(response.headers.location, url);
      continue;
    }
    const answer = new Headers();
    for (const [name, value] of Object.entries(response.headers)) {
      answer.set(name, [value].flat().join(', '));
    }
    const empty = status === 204 || status === 304;
    return new Response(empty ? null : (Readable.toWeb(response) as ReadableStream), {
      status,
      headers: answer,
    });
  }
  throw new TypeError('Too many redirects');
}

async function readFile(address: string, headers: Headers, files: boolean | string): Promise<Response> {
  let file: Blob;
  try {
    const path = await realpath(fileURLToPath(address));
    const folder = typeof files === 'string' ? (await realpath(files)) + sep : '';
    if (files === false || !path.startsWith(folder)) {
      return new Response(null, { status: 403 });
    }
    file = await openAsBlob(path);
  } catch {
    return new Response(null, { status: 404 });
  }
  const range = /bytes=(\d+)-(\d*)/.exec(headers.get('range') ?? '');
  if (!range) {
    return new Response(file, { headers: { 'content-length': String(file.size) } });
  }
  const from = Number(range[1]);
  const to = range[2] ? Math.min(Number(range[2]), file.size - 1) : file.size - 1;
  if (from > to) {
    return new Response(null, { status: 416, headers: { 'content-range': `bytes */${file.size}` } });
  }
  return new Response(file.slice(from, to + 1), {
    status: 206,
    headers: { 'content-length': String(to + 1 - from), 'content-range': `bytes ${from}-${to}/${file.size}` },
  });
}

/** `fetch` that also reads `file:` addresses, within what `reach` allows. */
export function createFetch(original: typeof fetch, { files = true, publicOnly }: Reach = {}): typeof fetch {
  const allowed = new Set(publicOnly?.except);
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const address = request ? request.url : String(input);
    const headers = new Headers(init?.headers ?? request?.headers);
    if (address.startsWith('file:')) {
      return readFile(address, headers, files);
    }
    if (!publicOnly || /^(data|blob):/.test(address)) {
      return original(input, init);
    }
    const method = init?.method ?? request?.method ?? 'GET';
    if (method !== 'GET') {
      throw new TypeError('A scene that is being rendered can only read');
    }
    return guarded(new URL(address), headers, init?.signal ?? request?.signal ?? null, allowed);
  };
}
