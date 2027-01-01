import { afterEach, describe, expect, it, vi } from 'vitest';
import { cloudProviders, type Connection, offersOf } from '../../src/ai/services/cloud';
import type { Provider, RunContext } from '../../src/ai/providers';
import { mergeModels, MODELS, recommended } from '../../src/ai/registry/registry';
import { aiProvider } from '../../src/ai/services/vercel';

const json = (d: unknown, status = 200): Response =>
  new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
const sse = (...l: unknown[]): Response =>
  new Response(l.map((d) => `data: ${JSON.stringify(d)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
const calls: { url: string; method: string; body: any; headers: Headers }[] = [];
function net(routes: Record<string, (body: any, url: string) => Response>): void {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (u: string | URL, init: RequestInit = {}) => {
      const url = String(u);
      const body =
        typeof init.body === 'string'
          ? JSON.parse(init.body)
          : init.body instanceof FormData
            ? Object.fromEntries(init.body)
            : undefined;
      calls.push({ url, method: init.method ?? 'GET', body, headers: new Headers(init.headers) });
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
const of = (c: Connection, type: string): Provider => ([cloudProviders(c)[type]].flat() as Provider[])[0]!;
const PIC = { uri: '', blob: new Blob(['x'], { type: 'image/png' }) };
const SOUND = { uri: '', blob: new Blob(['RIFF'], { type: 'audio/wav' }), start: 0, end: 4, duration: 4 };
const TOOLS = [{ name: 'cut', description: 'Cuts', parameters: { type: 'object', properties: {} } }];
vi.mock('../../src/media/audio/samples', async (real) => ({
  ...(await real<object>()),
  soundPart: async (r: { start?: number; end?: number }) => ({
    wav: new Blob(['RIFF'], { type: 'audio/wav' }),
    duration: (r.end ?? 4) - (r.start ?? 0),
  }),
}));
vi.mock('mediabunny', async (real) => {
  const m = await real<any>();
  return {
    ...m,
    canEncodeAudio: async () => true,
    Input: class {},
    Output: class {},
    BufferTarget: class {
      buffer = new ArrayBuffer(2);
    },
    BlobSource: class {},
    Mp3OutputFormat: class {},
    Conversion: { init: async () => ({ execute: async () => {} }) },
  };
});
afterEach(() => vi.unstubAllGlobals());

describe('The list of models', () => {
  it('is complete: every entry has a name of its own, and dates are dates', () => {
    for (const [service, purposes] of Object.entries(MODELS.services)) {
      for (const purpose of Object.keys(purposes!)) {
        const l = recommended(MODELS, service as never, purpose as never, new Date('2000-01-01')).models;
        expect(l.length, `${service}/${purpose}`).toBeGreaterThan(0);
        expect(new Set(l.map((m) => m.id)).size).toBe(l.length);
        const x = (purposes as any)[purpose];
        for (const m of x.models ?? x) {
          if (m.until) {
            expect(Number.isNaN(+new Date(m.until))).toBe(false);
          }
        }
      }
    }
  });
  it('drops what a service has stopped, and takes yours purpose by purpose', () => {
    const ids = (d: string) =>
      recommended(MODELS, 'openai', 'transcription', new Date(d)).models.map((m) => m.id);
    expect(ids('2027-02-25')[0]).toBe('whisper-1');
    expect(ids('2027-02-26')).toEqual(['gpt-transcribe']);
    const r = mergeModels({ services: { openai: { chat: [{ id: 'mine' }] } } });
    expect(recommended(r, 'openai', 'chat').models[0]).toMatchObject({ id: 'mine', label: 'mine' });
    expect(r.services.openai!.image).toBe(MODELS.services.openai!.image);
    expect(r.services.gemini).toBe(MODELS.services.gemini);
    const f = mergeModels((m) => {
      delete m.services.gemini;
      return m;
    });
    expect(f.services.gemini).toBeUndefined();
    expect(MODELS.services.gemini).toBeDefined();
    expect(() => mergeModels({} as never)).toThrow('services');
  });
  it('comes first in what is offered, without what the key can’t use', async () => {
    net({
      'https://api.openai.com/v1/models': () =>
        json({
          data: [
            'gpt-6.2-sol',
            'gpt-6.2-sol-2026-11-01',
            'gpt-image-2.6-flare',
            'gpt-realtime-2.1',
            'whisper-1',
            'text-embedding-3-large',
          ].map((id) => ({ id })),
        }),
    });
    const c: Connection = { service: 'openai', apiKey: 'sk' };
    expect((await offersOf(c, 'chat')).map((m) => [m.id, !!m.recommended])).toEqual([
      ['gpt-6.2-sol', true],
      ['gpt-6.2-sol-2026-11-01', false],
    ]);
    expect((await offersOf(c, 'image')).map((m) => m.id)).toEqual(['gpt-image-2.6-flare']);
    expect(await offersOf(c, 'video')).toEqual([]);
  });
  it('asks Hugging Face which of them somebody runs, and can leave out the rest', async () => {
    net({
      'https://huggingface.co/api/models/': (_, u) =>
        json({
          inferenceProviderMapping: /Klein|klein/.test(u)
            ? { 'fal-ai': { status: 'live', task: 'image-to-image' } }
            : /2512/.test(u)
              ? { 'fal-ai': { status: 'live', task: 'text-to-image' } }
              : /chatterbox$/.test(u.split('?')[0]!)
                ? { 'fal-ai': { status: 'live', task: 'text-to-speech' } }
                : {},
        }),
      'https://huggingface.co/api/models?': () => json([{ id: 'x/other' }]),
    });
    const c: Connection = { service: 'huggingface', apiKey: 'hf' };
    expect((await offersOf(c, 'image')).map((m) => m.id)).toEqual(['Qwen/Qwen-Image-2512', 'x/other']);
    expect((await offersOf(c, 'imageEdit')).map((m) => m.id)).toContain(
      'black-forest-labs/flux-3-image-klein',
    );
    expect((await offersOf(c, 'speech')).map((m) => m.id)).toEqual(['ResembleAI/chatterbox']);
  });
  it('is what a connection uses when it names no models', () => {
    const p = cloudProviders({ service: 'gemini', apiKey: 'k' });
    expect([p['text-to-music']].flat()[0]).toMatchObject({ id: 'gemini:lyria-4' });
    expect(JSON.stringify(cloudProviders({ service: 'huggingface' })['text-to-music'])).not.toContain(
      'Music3',
    );
    expect(cloudProviders({ service: 'gemini', models: {} })).toEqual({});
  });
});
describe('OpenAI', () => {
  it('sends short pieces to a model that doesn’t time words', async () => {
    vi.stubGlobal('OfflineAudioContext', class {});
    net({ 'https://api.openai.com/v1/audio/transcriptions': () => json({ text: 'hello' }) });
    const r = await of(
      { service: 'openai', apiKey: 'sk', models: { transcription: ['gpt-transcribe'] } },
      'speech-to-text',
    ).run!({ audio: { ...SOUND, end: 45, duration: 45 }, language: 'en' }, ctx());
    expect(calls).toHaveLength(3);
    expect(calls[0]!.body).toMatchObject({ model: 'gpt-transcribe', 'languages[]': 'en' });
    expect(r.data.segments.map((s: any) => s.start)).toEqual([0, 20, 40]);
  });
});
describe('Settings of one model', () => {
  it('join the form, and go where only that company looks', async () => {
    net({
      'https://api.openai.com/v1/images/generations': () =>
        json({ created: 1, data: [{ b64_json: 'QUJD' }] }),
    });
    const p = of({ service: 'openai', apiKey: 'sk' }, 'text-to-image');
    expect(Object.keys(p.inputs as object)).toEqual([
      'prompt',
      'references',
      'ratio',
      'quality',
      'background',
    ]);
    await p.run!({ prompt: 'A cat', ratio: '16:9', quality: 'low', background: 'auto' }, ctx());
    expect(calls[0]!.body).toMatchObject({
      model: 'gpt-image-2.6-sunburst',
      size: '1536x1024',
      quality: 'low',
      background: 'auto',
    });
  });
});
describe('Files a model takes', () => {
  it('shows a list for as many as it says, and one picture when nobody said', () => {
    const inputs = (type: string, c: Connection) => of(c, type).inputs as Record<string, any>;
    const edit = inputs('image-edit', { service: 'openai' });
    expect(edit.references).toMatchObject({ type: 'array', maxItems: 15 });
    expect(edit.reference).toBeUndefined();
    expect(
      Object.keys(inputs('image-edit', { service: 'openai', models: { imageEdit: ['unknown'] } })),
    ).toEqual(['prompt', 'image']);
    expect(inputs('text-to-image', { service: 'gemini' }).references.maxItems).toBe(14);
    const film = inputs('text-to-video', {
      service: 'gemini',
      models: {
        video: [
          {
            id: 'veo-x',
            label: 'X',
            fields: {
              references: { kind: 'image', list: true, most: 9 },
              videos: { kind: 'video', list: true, most: 3 },
              sounds: { kind: 'audio', list: true, most: 3 },
            },
          },
        ],
      },
    });
    expect([film.references.maxItems, film.videos.maxItems, film.sounds.maxItems]).toEqual([9, 3, 3]);
    expect(
      inputs('image-to-video', {
        service: 'gemini',
        models: { videoFromImage: [{ id: 'veo-x', label: 'X', fields: { last: { kind: 'image' } } }] },
      }).last,
    ).toBeDefined();
  });
  it('sends all of them', async () => {
    net({
      'https://generativelanguage.googleapis.com/v1beta/models/': () =>
        json({
          candidates: [
            {
              content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'QUJD' } }] },
              finishReason: 'STOP',
            },
          ],
        }),
    });
    await of({ service: 'gemini', apiKey: 'k' }, 'image-edit').run!(
      { prompt: 'Together', image: PIC, references: [PIC, PIC, PIC] },
      ctx(),
    );
    expect(calls[0]!.body.contents[0].parts.filter((p: any) => p.inlineData)).toHaveLength(4);
  });
});
describe('Anthropic', () => {
  it('answers with words and tools, and gets its own thoughts back', async () => {
    net({
      'https://api.anthropic.com/v1/messages': () =>
        sse(
          {
            type: 'message_start',
            message: {
              id: 'm',
              type: 'message',
              role: 'assistant',
              model: 'x',
              content: [],
              usage: { input_tokens: 1, output_tokens: 1 },
            },
          },
          {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'thinking', thinking: '', signature: '' },
          },
          { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Hm' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Sure' } },
          { type: 'content_block_stop', index: 1 },
          {
            type: 'content_block_start',
            index: 2,
            content_block: { type: 'tool_use', id: 't1', name: 'cut', input: {} },
          },
          {
            type: 'content_block_delta',
            index: 2,
            delta: { type: 'input_json_delta', partial_json: '{"at":' },
          },
          { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '2}' } },
          { type: 'content_block_stop', index: 2 },
          {
            type: 'message_delta',
            delta: { stop_reason: 'tool_use', stop_sequence: null },
            usage: { output_tokens: 9 },
          },
          { type: 'message_stop' },
        ),
    });
    const p = of({ service: 'anthropic', apiKey: 'k', models: { chat: ['claude-opus-5-6'] } }, 'llm');
    const hi = { role: 'user', content: [{ type: 'text', text: 'Cut' }] };
    const r: any = await p.run!({ system: 'S', tools: TOOLS, messages: [hi] } as never, ctx());
    expect(r).toEqual({ text: 'Sure', toolCalls: [{ id: 't1', name: 'cut', input: { at: 2 } }] });
    expect(calls[0]!.headers.get('x-api-key')).toBe('k');
    expect(calls[0]!.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(calls[0]!.headers.get('authorization')).toBeNull();
    await p.run!(
      {
        system: 'S',
        tools: TOOLS,
        messages: [
          hi,
          { role: 'assistant', text: 'Sure', toolCalls: r.toolCalls },
          { role: 'tool', results: [{ id: 't1', content: [{ type: 'text', text: 'Done' }] }] },
        ],
      } as never,
      ctx(),
    );
    const sent = calls[1]!.body.messages;
    expect(sent[1].content[0]).toMatchObject({ type: 'thinking', thinking: 'Hm', signature: 'sig' });
    expect(sent[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1' });
  });
  it('says what went wrong', async () => {
    net({
      'https://api.anthropic.com/v1/messages': () =>
        json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401),
    });
    await expect(
      of({ service: 'anthropic', models: { chat: ['x'] } }, 'llm').run!(
        {
          system: 'S',
          tools: [],
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
        } as never,
        ctx(),
      ),
    ).rejects.toThrow('invalid x-api-key');
  });
});
describe('Google Gemini', () => {
  const G = 'https://generativelanguage.googleapis.com/v1beta';
  const made = (type: string, more: object) =>
    json({
      steps: [
        { type: 'user_input', content: [] },
        { type: 'model_output', content: [{ type, ...more }] },
      ],
      status: 'completed',
    });
  it('uses tools and returns the signature that came with them', async () => {
    net({
      [`${G}/models/gemini-4-neon:streamGenerateContent`]: () =>
        sse(
          { candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: 'On it' }] } }] },
          {
            candidates: [
              {
                content: {
                  parts: [{ functionCall: { name: 'cut', args: { at: 1 } }, thoughtSignature: 'abc' }],
                },
              },
            ],
          },
        ),
    });
    const p = of({ service: 'gemini', apiKey: 'k', models: { chat: ['gemini-4-neon'] } }, 'llm');
    const hi = { role: 'user', content: [{ type: 'text', text: 'Cut' }] };
    const r: any = await p.run!({ system: 'S', tools: TOOLS, messages: [hi] } as never, ctx());
    expect(r).toMatchObject({ text: 'On it', toolCalls: [{ name: 'cut', input: { at: 1 } }] });
    await p.run!(
      {
        system: 'S',
        tools: TOOLS,
        messages: [
          hi,
          { role: 'assistant', text: 'On it', toolCalls: r.toolCalls },
          {
            role: 'tool',
            results: [
              {
                id: r.toolCalls[0].id,
                content: [
                  { type: 'text', text: 'Done' },
                  { type: 'image', mimeType: 'image/png', data: 'QQ==' },
                ],
              },
            ],
          },
        ],
      } as never,
      ctx(),
    );
    const c = calls[1]!.body.contents;
    expect(c[1].parts.at(-1).thoughtSignature).toBe('abc');
    expect(c[2].parts[0].functionResponse).toMatchObject({ name: 'cut' });
    expect(c[2].parts[0].functionResponse.parts[0].inlineData.data).toBe('QQ==');
    expect(calls[0]!.headers.get('x-goog-api-key')).toBe('k');
  });
  it('makes pictures, film, music and speech, and times words', async () => {
    const at: Record<string, () => Response> = {
      'gemini-nano-banana-3': () => made('image', { mime_type: 'image/png', data: 'QUJD' }),
      'gemini-omni-1.2-flash': () => made('video', { mime_type: 'video/mp4', data: 'QUJD' }),
      'lyria-4': () => made('audio', { mime_type: 'audio/mpeg', data: 'QUJD' }),
      'gemini-3.8-flash-tts': () => made('audio', { mime_type: 'audio/wav', data: 'QUJD' }),
      'gemini-transcribe-1': () =>
        made('text', {
          text: 'Hello world',
          annotations: [
            { type: 'word_info', text: 'Hello', start_offset: '0.100s', end_offset: '0.400s' },
            { type: 'word_info', text: 'world', start_offset: '0.5s', end_offset: '0.8s' },
          ],
        }),
    };
    net({
      [`${G}/interactions`]: (b) => at[b.model]!(),
      [`${G}/models/`]: () =>
        json({
          candidates: [
            {
              content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'QUJD' } }] },
              finishReason: 'STOP',
            },
          ],
        }),
    });
    const c: Connection = { service: 'gemini', apiKey: 'k' };
    const pic = (await of(c, 'image-edit').run!({ prompt: 'Night', image: PIC, ratio: '16:9' }, ctx()))
      .outputs![0]!;
    expect(await pic.blob!.text()).toBe('ABC');
    expect(calls[0]!.body).toMatchObject({
      generationConfig: { imageConfig: { aspectRatio: '16:9' } },
      contents: [{ parts: [{ text: 'Night' }, { inlineData: { data: 'eA==' } }] }],
    });
    await of(c, 'image-to-video').run!({ image: PIC, prompt: '', duration: 7 }, ctx());
    expect(calls.at(-1)!.body).toMatchObject({ response_format: [{ type: 'video', duration: '8s' }] });
    await of(c, 'text-to-music').run!({ prompt: 'Strings', instrumental: true, duration: 60 }, ctx());
    expect(JSON.stringify(calls.at(-1)!.body.input)).toContain('no vocals');
    await of(c, 'text-to-speech').run!({ text: 'Hi', voice: 'Puck', directions: 'calm' }, ctx());
    console.log(calls.at(-1)!.url, JSON.stringify(calls.at(-1)!.body));
    expect((await of(c, 'speech-to-text').run!({ audio: SOUND }, ctx())).data.words).toEqual([
      { text: 'Hello', start: 0.1, end: 0.4 },
      { text: 'world', start: 0.5, end: 0.8 },
    ]);
  });
});
describe('The AI SDK', () => {
  it('gives any model of its own as a provider', async () => {
    const seen: any[] = [];
    const model = {
      specificationVersion: 'v4',
      provider: 'mine',
      modelId: 'draw',
      maxImagesPerCall: 1,
      doGenerate: async (o: any) => {
        seen.push(o);
        return {
          images: ['QUJD'],
          warnings: [],
          response: { timestamp: new Date(), modelId: 'draw', headers: {} },
        };
      },
    };
    const p = aiProvider('text-to-image', model as never, { label: 'Mine' });
    expect(p).toMatchObject({ id: 'draw', label: 'Mine' });
    expect(await (await p.run!({ prompt: 'A cat', ratio: '1:1' }, ctx())).outputs![0]!.blob!.text()).toBe(
      'ABC',
    );
    expect(seen[0]).toMatchObject({ prompt: 'A cat', aspectRatio: '1:1' });
  });
});
