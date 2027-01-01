import { afterEach, describe, expect, it, vi } from 'vitest';
import { cloudProviders, CLOUDS, type Connection } from '../../src/ai/services/cloud';
import type { Provider, RunContext } from '../../src/ai/providers';

const json = (d: unknown, status = 200): Response =>
  new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
const calls: { url: string; method: string; body: any; auth: string | null }[] = [];
/** Answers by the start of an address. */
function net(routes: Record<string, (body: any, url: string) => Response>): void {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (u: string | URL | Request, init: RequestInit = {}) => {
      const url = String(u instanceof Request ? u.url : u);
      const body =
        typeof init.body === 'string'
          ? JSON.parse(init.body)
          : init.body instanceof FormData
            ? Object.fromEntries(init.body)
            : undefined;
      calls.push({
        url,
        method: init.method ?? 'GET',
        body,
        auth: new Headers(init.headers).get('authorization'),
      });
      const k = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((r) => url.startsWith(r));
      if (!k) {
        throw new TypeError(`nobody at ${url}`);
      }
      return routes[k]!(body, url);
    }),
  );
}
const ctx = (): RunContext => ({
  signal: new AbortController().signal,
  progress: () => {},
  type: '',
  provider: '',
});
const run = (c: Connection, type: string, input: object, id?: string) => {
  const p = ([cloudProviders(c)[type]].flat() as Provider[]).find((x) => !id || x.id === id)!;
  return p.run!(input, ctx());
};
const PIC = { uri: '', blob: new Blob(['x'], { type: 'image/png' }) };
const SOUND = { uri: '', blob: new Blob(['RIFF'], { type: 'audio/wav' }), start: 0, end: 4, duration: 4 };
afterEach(() => vi.unstubAllGlobals());

describe('OpenRouter', () => {
  const OR = 'https://openrouter.ai/api/v1';
  const c = (models: Connection['models']): Connection => ({
    service: 'openrouter',
    apiKey: 'sk-or-1',
    models,
  });
  it('checks a key and lists models by what they are for', async () => {
    net({
      [`${OR}/key`]: () => json({ error: { message: 'No' } }, 401),
      [`${OR}/models?output_modalities=text`]: () =>
        json({
          data: [
            { id: 'a/plain', supported_parameters: [] },
            { id: 'a/tools', name: 'Tools', supported_parameters: ['tools'] },
          ],
        }),
      [`${OR}/models?output_modalities=speech`]: () =>
        json({ data: [{ id: 'b/say', supported_voices: ['george'] }] }),
      [`${OR}/videos/models`]: () =>
        json({
          data: [
            { id: 'v/one', supported_durations: [4, 8], supported_frame_images: ['first_frame'] },
            { id: 'v/two', supported_durations: [5] },
          ],
        }),
    });
    await expect(CLOUDS.openrouter.check(c({}))).rejects.toThrow('refused this key');
    expect(calls[0]!.auth).toBe('Bearer sk-or-1');
    expect(await CLOUDS.openrouter.list(c({}), 'chat')).toEqual([{ id: 'a/tools', label: 'Tools' }]);
    expect((await CLOUDS.openrouter.list(c({}), 'speech'))[0]!.voices).toEqual(['george']);
    expect((await CLOUDS.openrouter.list(c({}), 'videoFromImage')).map((m) => m.id)).toEqual(['v/one']);
    expect(await CLOUDS.openrouter.list(c({}), 'video')).toHaveLength(2);
  });
  it('makes pictures and video the way it asks for them', async () => {
    let asked = 0;
    net({
      [`${OR}/images`]: () => json({ data: [{ b64_json: 'QUJD', media_type: 'image/png' }] }),
      [`${OR}/videos`]: () => json({ id: 'job-1', status: 'pending', polling_url: '/x' }, 202),
      [`${OR}/videos/job-1`]: () => {
        asked++;
        return json({
          id: 'job-1',
          status: 'completed',
          polling_url: '/x',
          unsigned_urls: [`${OR}/videos/job-1/content?index=0`],
        });
      },
      [`${OR}/videos/job-1/content`]: () =>
        new Response(new Blob(['film'], { type: 'video/mp4' }), { headers: { 'content-type': 'video/mp4' } }),
    });
    const pic = await run(c({ image: ['p/one'] }), 'text-to-image', { prompt: 'A cat', ratio: '16:9' });
    expect(await pic.outputs![0]!.blob!.text()).toBe('ABC');
    expect(calls[0]!.body).toMatchObject({ model: 'p/one', prompt: 'A cat', aspect_ratio: '16:9' });
    await run(c({ imageEdit: ['p/two'] }), 'image-edit', { prompt: 'Night', image: PIC });
    expect(calls.at(-1)!.body.input_references).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,eA==' } },
    ]);
    const film = await run(
      c({ videoFromImage: [{ id: 'v/one', label: 'One', fields: { duration: { choices: [4, 8] } } }] }),
      'image-to-video',
      { image: PIC, prompt: 'Rain', duration: 7 },
    );
    const sent = calls.find((x) => x.method === 'POST' && x.url.endsWith('/videos'))!.body;
    expect(sent).toMatchObject({
      model: 'v/one',
      duration: 8,
      frame_images: [{ frame_type: 'first_frame' }],
    });
    expect(asked).toBe(1);
    expect(await film.outputs![0]!.blob!.text()).toBe('film');
    expect(calls.at(-1)!.auth).toBe('Bearer sk-or-1');
  });
  it('asks for word times, and does without when a model has none', async () => {
    net({
      [`${OR}/audio/transcriptions`]: (b) =>
        b.response_format === 'verbose_json'
          ? json({ error: { message: 'not supported' } }, 400)
          : json({ text: 'hello there' }),
    });
    const r = await run(c({ transcription: ['t/one'] }), 'speech-to-text', { audio: SOUND });
    expect(calls.map((x) => x.body.response_format)).toEqual(['verbose_json', 'json']);
    expect(r.data.segments[0]).toMatchObject({ text: 'hello there', start: 0 });
  });
  it('names its models so that two services can have the same one', () => {
    const p = cloudProviders(c({ image: ['p/one'], chat: ['c/one'] }));
    expect(Object.keys(p).sort()).toEqual(['llm', 'text-to-image']);
    expect([p['text-to-image']].flat()[0]).toMatchObject({ id: 'openrouter:p/one', metered: true });
  });
});
describe('Hugging Face', () => {
  const c = (models: Connection['models']): Connection => ({
    service: 'huggingface',
    apiKey: 'hf_1',
    models,
  });
  it('finds models that somebody runs, and asks through their own library', async () => {
    const map = (task: string, who = 'fal-ai') =>
      json({ inferenceProviderMapping: { [who]: { status: 'live', providerId: 'fal/x', task } } });
    net({
      'https://huggingface.co/api/models?': () => json([{ id: 'open/flux' }]),
      'https://huggingface.co/api/models/open/flux': () => map('text-to-image', 'hf-inference'),
      'https://huggingface.co/api/models/open/say': () => map('text-to-speech'),
      'https://router.huggingface.co/fal-ai/fal/x': () => json({ audio: { url: 'https://cdn.test/a.wav' } }),
      'https://router.huggingface.co/hf-inference/': () =>
        new Response(new Blob(['pic'], { type: 'image/png' }), { headers: { 'content-type': 'image/png' } }),
      'https://cdn.test/a.wav': () => new Response(new Blob(['snd'], { type: 'audio/wav' })),
      'https://router.huggingface.co/v1/models': () =>
        json({
          data: [
            { id: 'open/chat', providers: [{ provider: 'x', supports_tools: true }] },
            { id: 'open/no', providers: [{ provider: 'x', supports_tools: false }] },
          ],
        }),
    });
    expect(await CLOUDS.huggingface.list(c({}), 'image')).toEqual([{ id: 'open/flux', label: 'flux' }]);
    expect(calls[0]!.url).toContain('inference_provider=all&pipeline_tag=text-to-image');
    expect((await CLOUDS.huggingface.list(c({}), 'chat')).map((m) => m.id)).toEqual(['open/chat']);
    const r = await run(c({ image: ['open/flux'] }), 'text-to-image', { prompt: 'A cat', ratio: '1:1' });
    expect(await r.outputs![0]!.blob!.text()).toBe('pic');
    const sent = calls.find((x) => x.url.includes('/hf-inference/'))!;
    expect(sent.auth).toBe('Bearer hf_1');
    expect(sent.body).toMatchObject({ inputs: 'A cat', parameters: { width: 1024 } });
    expect(
      await (
        await run(c({ speech: ['open/say'] }), 'text-to-speech', { text: 'Hi' })
      ).outputs![0]!.blob!.text(),
    ).toBe('snd');
  });
});
describe('LiteLLM', () => {
  const c = (models: Connection['models'], baseURL = 'https://llm.test/v1/'): Connection => ({
    service: 'litellm',
    apiKey: 'sk-1',
    baseURL,
    models,
  });
  it('sorts models by mode, and asks at the usual addresses', async () => {
    net({
      'https://llm.test/v1/model/info': () =>
        json({
          data: [
            { model_name: 'gpt', model_info: { mode: 'chat' } },
            { model_name: 'gpt', model_info: { mode: 'chat' } },
            { model_name: 'hear', model_info: { mode: 'audio_transcription' } },
            { model_name: 'film', model_info: { mode: 'video_generation' } },
            { model_name: 'old', model_info: { mode: null } },
          ],
        }),
      'https://llm.test/v1/audio/speech': () =>
        new Response(new Blob(['x'], { type: 'audio/mpeg' }), { headers: { 'content-type': 'audio/mpeg' } }),
    });
    expect((await CLOUDS.litellm.list(c({}), 'chat')).map((m) => m.id)).toEqual(['gpt', 'old']);
    expect((await CLOUDS.litellm.list(c({}), 'videoFromImage')).map((m) => m.id)).toEqual(['film']);
    await run(c({ speech: ['tts'] }), 'text-to-speech', { text: 'Hi' });
    expect(calls.at(-1)).toMatchObject({
      url: 'https://llm.test/v1/audio/speech',
      body: { model: 'tts', voice: 'alloy' },
    });
    const p = cloudProviders(c({ video: ['film'] }));
    expect(Object.keys(p)).toEqual(['text-to-video']);
    await expect(CLOUDS.litellm.check(c({}, 'llm.test'))).rejects.toThrow('address');
  });
  it('offers everything when a key may not ask what models are for', async () => {
    net({
      'https://llm.test/v1/model/info': () => json({}, 403),
      'https://llm.test/v1/models': () => json({ data: [{ id: 'any' }] }),
    });
    expect(await CLOUDS.litellm.list(c({}), 'image')).toEqual([{ id: 'any', label: 'any' }]);
  });
});
