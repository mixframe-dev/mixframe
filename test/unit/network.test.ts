import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFetch } from '../../src/node/network';

const folder = mkdtempSync(join(tmpdir(), 'media-'));
const outside = mkdtempSync(join(tmpdir(), 'secret-'));
const url = (path: string): string => pathToFileURL(path).href;
let server: Server;
let port: number;
let asked = 0;
beforeAll(async () => {
  writeFileSync(join(folder, 'clip.txt'), '0123456789');
  writeFileSync(join(outside, 'key.txt'), 'secret');
  symlinkSync(join(outside, 'key.txt'), join(folder, 'link.txt'));
  server = createServer((req, res) => {
    asked++;
    if (req.url === '/away') {
      res.writeHead(302, { location: `http://127.0.0.1:${port}/x` }).end();
      return;
    }
    res.end('inside');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => void server.close());

describe('files', () => {
  const read = createFetch(fetch, { files: folder });
  it('reads a folder, whole or in part', async () => {
    expect(await (await read(url(join(folder, 'clip.txt')))).text()).toBe('0123456789');
    const part = await read(url(join(folder, 'clip.txt')), { headers: { range: 'bytes=2-4' } });
    expect([part.status, await part.text(), part.headers.get('content-range')]).toEqual([
      206,
      '234',
      'bytes 2-4/10',
    ]);
  });
  it('reads nothing outside of it', async () => {
    for (const path of [join(outside, 'key.txt'), join(folder, 'link.txt'), '/etc/passwd']) {
      expect((await read(url(path))).status).toBe(403);
    }
    expect((await read(`${url(folder)}/../${outside.split('/').at(-1)}/key.txt`)).status).toBe(403);
    expect((await createFetch(fetch, { files: false })(url(join(folder, 'clip.txt')))).status).toBe(403);
  });
});

describe('private addresses', () => {
  const guarded = createFetch(fetch, { publicOnly: { except: [] } });
  it('are refused however they are written', async () => {
    asked = 0;
    for (const host of ['127.0.0.1', 'localhost', '2130706433', '0x7f.1', '[::1]', '[::ffff:127.0.0.1]']) {
      await expect(guarded(`http://${host}:${port}/`), host).rejects.toThrow();
    }
    await expect(guarded('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/private/);
    expect(asked).toBe(0);
  });
  it('may be named, but not reached by way of a redirect', async () => {
    const some = createFetch(fetch, { publicOnly: { except: ['localhost'] } });
    expect(await (await some(`http://localhost:${port}/`)).text()).toBe('inside');
    asked = 0;
    await expect(some(`http://localhost:${port}/away`)).rejects.toThrow(/private/);
    expect(asked).toBe(1);
  });
  it('can only be read from', async () => {
    await expect(guarded('https://example.com', { method: 'POST' })).rejects.toThrow(/only read/);
  });
});
