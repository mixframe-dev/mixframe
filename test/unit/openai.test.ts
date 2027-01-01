import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discover, openaiCompatible } from '../../src/ai/services/openai';
import { Providers } from '../../src/ai/providers';
import { openaiProxy } from '../../src/server/openai';

/** A company's server, as strict as it needs to be. */
const seen: { path: string; method: string; auth?: string; body: any; form?: FormData }[] = [];
let url = '';
let polls = 0;
const server = http.createServer(async (q, r) => {
  const parts: Buffer[] = [];
  for await (const c of q) {
    parts.push(c as Buffer);
  }
  const raw = Buffer.concat(parts);
  const type = q.headers['content-type'] ?? '';
  const form = type.includes('multipart')
    ? await new Response(raw, { headers: { 'content-type': type } }).formData()
    : undefined;
  const path = q.url!.replace('/v1', '');
  const body = form ? Object.fromEntries(form) : raw.length ? JSON.parse(raw.toString()) : null;
  seen.push({ path, method: q.method!, auth: q.headers.authorization, body, form });
  const json = (d: unknown, s = 200): void =>
    void r.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(d));
  if (q.headers.authorization !== 'Bearer secret') {
    return json({ error: { message: 'Bad key secret' } }, 401);
  }
  if (path === '/audio/speech') {
    return void r.writeHead(200, { 'content-type': 'application/octet-stream' }).end('sound');
  }
  if (path === '/audio/voices') {
    return q.method === 'POST'
      ? json({ id: 'voice_9', object: 'audio.voice' })
      : json({ voices: ['af_sky', { id: 'bob', name: 'Bob' }] });
  }
  if (path === '/audio/transcriptions') {
    return json({
      language: 'english',
      duration: 2,
      text: 'Hello there',
      words: [
        { word: 'Hello', start: 0, end: 0.5 },
        { word: 'there', start: 0.6, end: 1 },
      ],
    });
  }
  if (path === '/images/generations') {
    return json({ created: 1, output_format: 'webp', data: [{ b64_json: 'YWJj' }] });
  }
  if (path === '/images/edits') {
    return json({ created: 1, data: [{ url: 'https://files.example/x.png' }] });
  }
  if (path === '/audio/music') {
    return json({ data: [{ url: 'https://files.example/x.mp3' }] });
  }
  if (path === '/videos' && q.method === 'POST') {
    polls = 0;
    return json({ id: 'video_1', object: 'video', status: 'queued', progress: 0 });
  }
  if (path === '/videos/video_1' && q.method === 'DELETE') {
    return json({ id: 'video_1', deleted: true });
  }
  if (path === '/videos/video_1') {
    return json({ id: 'video_1', status: ++polls > 1 ? 'completed' : 'in_progress', progress: polls * 50 });
  }
  if (path === '/videos/video_1/content') {
    return void r.writeHead(200, { 'content-type': 'video/mp4' }).end('film');
  }
  if (path === '/chat/completions') {
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const d of [
      { content: 'Hel' },
      { content: 'lo' },
      { tool_calls: [{ index: 0, id: 'c1', function: { name: 'cut', arguments: '{"at"' } }] },
      { tool_calls: [{ index: 0, function: { arguments: ':2}' } }] },
    ]) {
      r.write(`data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`);
    }
    r.end('data: [DONE]\n\n');
    return;
  }
  return json({ error: { message: `No ${path}` } }, 404);
});
beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => void server.close());
const models = {
  speech: { model: 'tts', voices: ['sky', 'onyx'], clone: { field: 'speaker_audio_base64' } },
  transcription: 'stt',
  image: 'img',
  imageEdit: 'img',
  video: 'vid',
  chat: 'llm',
  music: { model: 'tune', params: { quality: 'high' } },
} as const;
const ask = async (p: Providers, type: string, input: object): Promise<any> =>
  p.run(type, input as never).done;
const last = () => seen.at(-1)!;
const sound = {
  uri: '',
  blob: new Blob(['RIFF'], { type: 'audio/wav' }),
  mimeType: 'audio/wav',
  start: 0,
  end: 2,
};
const image = { uri: '', blob: new Blob(['png'], { type: 'image/png' }), mimeType: 'image/png' };

for (const [how, make] of [
  [
    'a service',
    async () => {
      const p = new Providers();
      p.register(openaiCompatible({ baseURL: url, apiKey: 'secret', models: models as never }));
      return p;
    },
  ],
  [
    'the proxy',
    async () => {
      const handler = openaiProxy({
        basePath: '/api/ai',
        authorize: (q) => (q.headers.get('x-user') ? { id: q.headers.get('x-user')! } : null),
        upstream: { baseURL: url, apiKey: 'secret', models: models as never },
      });
      const p = new Providers();
      p.register(
        await discover({
          baseURL: 'http://page/api/ai',
          headers: { 'x-user': 'ada' },
          fetch: ((u: string, i: RequestInit) => handler(new Request(u, i))) as never,
        }),
      );
      return p;
    },
  ],
] as const) {
  describe(`through ${how}`, () => {
    let p: Providers;
    beforeAll(async () => {
      p = await make();
    });
    it('speaks, in a voice of its own or a copied one', async () => {
      const r = await ask(p, 'text-to-speech', { text: 'Hello', voice: 'onyx', speed: 1.2 });
      expect(await r.outputs[0].blob.text()).toBe('sound');
      expect(r.outputs[0].mimeType).toBe('audio/mpeg');
      expect(last()).toMatchObject({
        path: '/audio/speech',
        auth: 'Bearer secret',
        body: { model: 'tts', input: 'Hello', voice: 'onyx', speed: 1.2, response_format: 'mp3' },
      });
      await ask(p, 'text-to-speech', { text: 'Hello', sample: sound });
      expect(last().body).toMatchObject({ speaker_audio_base64: Buffer.from('RIFF').toString('base64') });
      expect(last().body.voice).toBeUndefined();
      await ask(p, 'text-to-speech', { text: 'Hello' });
      expect(last().body.voice).toBe('sky');
      await expect((p.get('text-to-speech').voices as () => Promise<unknown>)()).resolves.toEqual([
        { id: 'sky', name: 'Sky' },
        { id: 'onyx', name: 'Onyx' },
      ]);
    });
    it('writes down speech with the time of each word', async () => {
      const r = await ask(p, 'speech-to-text', { audio: sound });
      expect(r.data.words).toEqual([
        { text: 'Hello', start: 0, end: 0.5 },
        { text: 'there', start: 0.6, end: 1 },
      ]);
      expect(last().form!.getAll('timestamp_granularities[]')).toEqual(['word', 'segment']);
      expect(last().body).toMatchObject({ model: 'stt', response_format: 'verbose_json' });
    });
    it('makes and edits pictures', async () => {
      const r = await ask(p, 'text-to-image', { prompt: 'A cat', ratio: '9:16' });
      expect(r.outputs).toEqual([{ base64: 'YWJj', mimeType: 'image/webp' }]);
      expect(last().body).toEqual({ model: 'img', prompt: 'A cat', size: '1024x1536' });
      const e = await ask(p, 'image-edit', { image, prompt: 'Night' });
      expect(e.outputs[0].uri).toBe('https://files.example/x.png');
      expect(last().form!.get('image')).toBeInstanceOf(Blob);
    });
    it('waits for a film', async () => {
      const r = await ask(p, 'text-to-video', { prompt: 'Waves', duration: 8, ratio: '16:9' });
      expect(await r.outputs[0].blob.text()).toBe('film');
      expect(seen.find((x) => x.path === '/videos' && x.body?.seconds === '8')?.body).toMatchObject({
        model: 'vid',
        prompt: 'Waves',
        size: '1280x720',
      });
      expect(last().path).toBe('/videos/video_1/content');
    }, 15000);
    it('cancels a film', async () => {
      const job = p.run('text-to-video', { prompt: 'Waves', duration: 8 });
      await new Promise((r) => setTimeout(r, 300));
      job.cancel();
      await expect(job.done).rejects.toThrow();
      await new Promise((r) => setTimeout(r, 200));
      expect(last()).toMatchObject({ method: 'DELETE', path: '/videos/video_1' });
    });
    it('sends settings the page never sees', async () => {
      const r = await ask(p, 'text-to-music', { prompt: 'Strings', duration: 12 });
      expect(r.outputs[0]).toEqual({ uri: 'https://files.example/x.mp3', mimeType: 'audio/mpeg' });
      expect(last().body).toMatchObject({ model: 'tune', duration: 12, quality: 'high' });
    });
    it('talks, and calls tools', async () => {
      let said = '';
      const r = await p.run(
        'llm',
        {
          system: 'Be brief',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
          tools: [{ name: 'cut', description: '', parameters: {} }],
        } as never,
        {
          onText: (d) => {
            said += d;
          },
        },
      ).done;
      expect([said, r.text, r.toolCalls]).toEqual([
        'Hello',
        'Hello',
        [{ id: 'c1', name: 'cut', input: { at: 2 } }],
      ]);
      expect(last().body.messages).toEqual([
        { role: 'system', content: 'Be brief' },
        { role: 'user', content: 'Hi' },
      ]);
    });
  });
}
describe('the proxy', () => {
  const make = (more = {}) => {
    const h = openaiProxy({
      basePath: '/ai',
      authorize: (q) => (q.headers.get('x-user') ? { id: q.headers.get('x-user')! } : null),
      upstream: { baseURL: url, apiKey: 'secret', models: models as never },
      ...more,
    });
    return (path: string, init: RequestInit = {}, user: string | null = 'ada') =>
      h(
        new Request(`http://x/ai${path}`, {
          ...init,
          headers: { ...(user ? { 'x-user': user } : {}), ...(init.headers as object) },
        }),
      );
  };
  const post = (body: object): RequestInit => ({
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
  it('says what there is and keeps settings to itself', async () => {
    const d = await (await make()('/models')).json();
    expect(d.data.find((m: any) => m.id === 'tune')).toEqual({
      id: 'tune',
      object: 'model',
      service: 'music',
    });
    expect(JSON.stringify(d)).not.toContain('secret');
  });
  it('refuses strangers, other models, other paths and large files', async () => {
    const h = make({ maxBytes: 100 });
    expect((await h('/models', {}, null)).status).toBe(401);
    expect((await h('/audio/speech', post({ model: 'expensive', input: 'x' }))).status).toBe(403);
    expect((await h('/files')).status).toBe(404);
    expect((await h('/responses', post({ model: 'tts' }))).status).toBe(404);
    expect((await h('/audio/speech', post({ model: 'tts', input: 'x'.repeat(200) }))).status).toBe(413);
  });
  it('asks before spending', async () => {
    const h = make({
      allow: (c: any, r: any) => (r.service === 'speech' ? `No credits left, ${c.id}` : true),
    });
    const r = await h('/audio/speech', post({ model: 'tts', input: 'x' }));
    expect(r.status).toBe(403);
    expect((await r.json()).error.message).toBe('No credits left, ada');
  });
  it('shows nobody another person’s job', async () => {
    const h = make();
    const { id } = await (await h('/videos', post({ model: 'vid', prompt: 'x' }))).json();
    expect(id).not.toBe('video_1');
    expect((await h(`/videos/${id}`)).status).toBe(200);
    expect((await h(`/videos/${id}`, {}, 'eve')).status).toBe(404);
    expect((await h('/videos/video_1')).status).toBe(404);
    expect((await h(`/videos/${id}/content`, {}, 'eve')).status).toBe(404);
    expect((await h(`/videos/${id}`, { method: 'DELETE' }, 'eve')).status).toBe(404);
  });
  it('does not pass on the company’s words about the key', async () => {
    const h = openaiProxy({
      authorize: () => ({ id: 'a' }),
      upstream: { baseURL: url, apiKey: 'wrong', models: { speech: 'tts' } },
    });
    const r = await h(new Request('http://x/audio/speech', post({ model: 'tts', input: 'x' })));
    expect(r.status).toBe(502);
    expect(await r.text()).not.toMatch(/secret|wrong/);
  });
});
