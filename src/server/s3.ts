/** Signs requests to an S3 bucket, or anything that speaks S3, for the editor's cloud projects. The keys stay here; the page only ever sees addresses that run out. */
import { createHash, createHmac } from 'node:crypto';
import type { S3Request } from '../storage/places';

export interface S3SignerOptions {
  bucket: string;
  region?: string;
  /** For R2, MinIO and others: `https://<account>.r2.cloudflarestorage.com`. Default is Amazon's. */
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** Who is asking, as the folder their projects live in, or null to refuse. Required: whoever gets an address can use it. */
  authorize(request: Request): Promise<string | null> | string | null;
  /** Seconds an address works. Default 12 hours, so that an editing session can go on reading its media. Uploads get an hour. */
  expires?: number;
}
const hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const mac = (k: string | Buffer, s: string): Buffer => createHmac('sha256', k).update(s).digest();
const enc = (s: string): string =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
/** One signed address (Signature Version 4, in the query). */
export function signS3(
  o: Omit<S3SignerOptions, 'authorize' | 'expires'>,
  method: string,
  key: string,
  expires: number,
  query: Record<string, string> = {},
  now = new Date(),
): string {
  const region = o.region ?? 'us-east-1';
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const scope = `${stamp.slice(0, 8)}/${region}/s3/aws4_request`;
  // Amazon wants the bucket in the host name; others are told apart by the path.
  const base = new URL(
    o.endpoint ?? `https://${o.bucket}.s3.${region === 'us-east-1' ? '' : `${region}.`}amazonaws.com`,
  );
  const path = `${base.pathname.replace(/\/$/, '')}${o.endpoint ? `/${enc(o.bucket)}` : ''}/${key.split('/').map(enc).join('/')}`;
  const all: Record<string, string> = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${o.accessKeyId}/${scope}`,
    'X-Amz-Date': stamp,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
    ...(o.sessionToken ? { 'X-Amz-Security-Token': o.sessionToken } : {}),
  };
  const q = Object.entries(all)
    .map(([k, v]) => [enc(k), enc(v)])
    .sort(([a], [b]) => (a! < b! ? -1 : 1))
    .map((x) => x.join('='))
    .join('&');
  const text = [
    'AWS4-HMAC-SHA256',
    stamp,
    scope,
    hex([method, path, q, `host:${base.host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n')),
  ].join('\n');
  const secret = [stamp.slice(0, 8), region, 's3', 'aws4_request'].reduce<string | Buffer>(
    (k, s) => mac(k, s),
    `AWS4${o.secretAccessKey}`,
  );
  return `${base.origin}${path}?${q}&X-Amz-Signature=${mac(secret, text).toString('hex')}`;
}
/** Only what the editor itself asks for: its own projects, in the caller's own folder. */
const KEY = /^(index\/[\w-]+\.json|projects\/[\w-]+\/(project\.json|picture\.jpg|media\/[\w.-]+))$/;
const UNDER = /^(index\/|projects\/[\w-]+\/)$/;
export function s3Signer(o: S3SignerOptions): (request: Request) => Promise<Response> {
  if (typeof o.authorize !== 'function') {
    throw new TypeError('s3Signer needs an authorize function');
  }
  const answer = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  return async (request) => {
    if (request.method !== 'POST') {
      return answer(405, { error: { message: 'POST only' } });
    }
    const who = await o.authorize(request);
    if (!who || !/^[\w.@-]+$/.test(who) || /^\.+$/.test(who)) {
      return answer(401, { error: { message: 'Sign in first' } });
    }
    let list: S3Request[];
    try {
      list = ((await request.json()) as { requests: S3Request[] }).requests;
      if (!Array.isArray(list) || list.length > 5000) {
        throw 0;
      }
    } catch {
      return answer(400, { error: { message: 'That is not a request for addresses' } });
    }
    const urls: string[] = [];
    for (const { method, key } of list) {
      if (
        typeof key !== 'string' ||
        key.includes('..') ||
        !(method === 'LIST' ? UNDER : KEY).test(key) ||
        !['GET', 'PUT', 'DELETE', 'LIST'].includes(method)
      ) {
        return answer(400, { error: { message: 'That is not one of the editor’s files' } });
      }
      urls.push(
        method === 'LIST'
          ? signS3(o, 'GET', '', 300, { 'list-type': '2', prefix: `${who}/${key}` })
          : signS3(
              o,
              method,
              `${who}/${key}`,
              method === 'GET' ? (o.expires ?? 43200) : method === 'PUT' ? 3600 : 300,
            ),
      );
    }
    return answer(200, { urls });
  };
}
