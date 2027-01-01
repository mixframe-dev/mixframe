import { expect, test } from 'vitest';
import { s3Signer, signS3 } from '../../src/server/s3';
import { fileName, filesIn, type Place, placed } from '../../src/storage/places';

// The worked example in Amazon's own documentation of signed addresses.
const amazon = {
  bucket: 'examplebucket',
  region: 'us-east-1',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};
test('signs the way Amazon documents it', () => {
  expect(signS3(amazon, 'GET', 'test.txt', 86400, {}, new Date('2013-05-24T00:00:00Z'))).toContain(
    'X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
  );
});
test('hands out addresses only for the editor’s own files, in the caller’s folder', async () => {
  const sign = s3Signer({ ...amazon, authorize: (r) => r.headers.get('who') });
  const ask = (requests: unknown, who = 'ada') =>
    sign(
      new Request('http://x/', {
        method: 'POST',
        headers: who ? { who } : {},
        body: JSON.stringify({ requests }),
      }),
    );
  const good = await ask([
    { method: 'PUT', key: 'projects/a1/media/shot-1.mp4' },
    { method: 'LIST', key: 'index/' },
  ]);
  const { urls } = (await good.json()) as { urls: string[] };
  expect(good.status).toBe(200);
  expect(urls[0]).toContain('/ada/projects/a1/media/shot-1.mp4?');
  expect(urls[1]).toContain('prefix=ada%2Findex%2F');
  for (const key of [
    '../bob/index/a.json',
    'projects/a1/media/../../x',
    'secrets.txt',
    '/etc',
    'projects/a1/media/a/b',
  ]) {
    expect((await ask([{ method: 'GET', key }])).status, key).toBe(400);
  }
  expect((await ask([{ method: 'LIST', key: '' }])).status).toBe(400);
  expect((await ask([{ method: 'POST', key: 'index/a.json' }])).status).toBe(400);
  expect((await ask([], '')).status).toBe(401);
  expect((await ask([], '..')).status).toBe(401);
  expect((await ask([], 'a/b')).status).toBe(401);
});
test('media names are safe and never collide', () => {
  const a = fileName('Été à Paris (final) #2.MOV');
  const b = fileName('Été à Paris (final) #2.MOV');
  expect(a).toMatch(/^[\w-]+\.mov$/);
  expect(a).not.toBe(b);
  expect(fileName('...')).toMatch(/^[\w.-]+$/);
  expect(filesIn(`{"a":"project:${a}","b":"project:${a}","c":"https://x/y"}`)).toEqual([a]);
});
test('a place gets a project’s id before its first file, and hands back addresses that open', async () => {
  const kept = new Map<string, Blob>();
  const place = {
    put: async (p: string, f: string, d: Blob) => void kept.set(`${p}/${f}`, d),
    url: async (p: string, f: string) => (kept.has(`${p}/${f}`) ? `open:${p}/${f}` : null),
    load: async (id: string) => ({
      id,
      name: 'n',
      scene: `"project:${[...kept.keys()][0]!.split('/')[1]}" "project:gone.mp4"`,
    }),
  } as unknown as Place;
  const { storage, projects } = placed(place, async () => 'p1');
  const f = await storage.upload(new File(['x'], 'a.mp4', { type: 'video/mp4' }), {
    signal: new AbortController().signal,
    progress: () => {},
    kind: 'video',
  });
  expect(f.uri).toMatch(/^project:a-\w+\.mp4$/);
  expect(storage.resolve!(f.uri)).toBe(`open:p1/${f.uri.slice(8)}`);
  await projects.load('p1');
  expect(storage.resolve!(f.uri)).toBe(`open:p1/${f.uri.slice(8)}`);
  expect(storage.resolve!('project:gone.mp4')).toBe('project:gone.mp4');
  expect(storage.resolve!('https://x/y.mp4')).toBe('https://x/y.mp4');
});
