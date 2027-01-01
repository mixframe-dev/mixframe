import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInference, inputReaders } from '../../src/ai';

const json = (d: unknown): Response =>
  new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } });
const HUB = 'https://huggingface.co/api';
const asked: string[] = [];
function net(routes: Record<string, (url: string) => Response>): void {
  asked.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (u: unknown) => {
      const url = String((u as Request)?.url ?? u);
      asked.push(url);
      const k = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((r) => url.startsWith(r));
      if (!k) {
        throw new TypeError(`nobody at ${url}`);
      }
      return routes[k]!(url);
    }),
  );
}
afterEach(() => vi.unstubAllGlobals());
const models = (...ids: string[]) => json({ data: ids.map((id) => ({ id })) });

describe('The library on its own', () => {
  it('uses the model that was chosen for each job, across services', async () => {
    net({
      'https://api.openai.com/v1/models': () =>
        models('gpt-6.3-astra', 'gpt-image-2.6-sunburst', 'gpt-image-2.6-flare'),
      [`${HUB}/whoami-v2`]: () => json({ name: 'x' }),
      [`${HUB}/models?`]: () => json([]),
      [`${HUB}/models/`]: () =>
        json({
          inferenceProviderMapping: { some: { status: 'live', providerId: 'x', task: 'text-to-image' } },
        }),
      'https://router.huggingface.co/v1/models': () => json({ data: [{ id: 'zai-org/GLM-5.4' }] }),
    });
    const ai = createInference();
    await ai.connect('openai', 'sk-1');
    await ai.connect('huggingface', 'hf_1');
    expect(ai.using('image')).toMatchObject({ service: 'openai', id: 'gpt-image-2.6-sunburst' });
    await ai.choose('huggingface', 'image', 'Qwen/Qwen-Image-2512');
    expect(ai.using('image')).toMatchObject({ service: 'huggingface', id: 'Qwen/Qwen-Image-2512' });
    expect(ai.providers.list('text-to-image')[0]!.id).toBe('huggingface:Qwen/Qwen-Image-2512');
    expect(ai.using('chat')!.service).toBe('openai');
    await ai.choose('openai', 'image', 'gpt-image-2.6-flare');
    expect(ai.using('image')!.id).toBe('gpt-image-2.6-flare');
    expect(ai.providers.list('text-to-image').map((p) => p.id)).toEqual([
      'openai:gpt-image-2.6-flare',
      'huggingface:Qwen/Qwen-Image-2512',
    ]);
    await ai.choose('openai', 'image', null);
    expect(ai.using('image')!.service).toBe('huggingface');
  });
  it('keeps choices, and which comes first', async () => {
    let kept: any[] = [];
    const keep = {
      load: () => kept,
      save: (l: any[]) => {
        kept = l;
      },
    };
    net({ 'https://api.openai.com/v1/models': () => models('gpt-6.3-astra', 'gpt-6-luna') });
    const a = createInference({ keep });
    await a.connect('openai', 'sk-1');
    await a.choose('openai', 'chat', 'gpt-6-luna');
    const b = createInference({ keep });
    await b.load();
    expect(b.using('chat')!.id).toBe('gpt-6-luna');
  });
  it('searches past the list, and takes links', async () => {
    net({
      [`${HUB}/models?`]: (u) => json(u.includes('search=wan') ? [{ id: 'x/wan-9' }] : []),
      [`${HUB}/models/`]: () => json({}),
      [`${HUB}/spaces?`]: () =>
        json([
          { id: 'y/wan-app', runtime: { stage: 'RUNNING' } },
          { id: 'y/broken', runtime: { stage: 'RUNTIME_ERROR' } },
        ]),
      [`${HUB}/spaces/`]: () => json({ runtime: { stage: 'RUNTIME_ERROR' } }),
    });
    const ai = createInference({ connections: { service: 'huggingface', models: {} } });
    expect((await ai.search('video', 'wan')).map((m) => m.id)).toEqual(['x/wan-9', 'spaces/y/wan-app']);
    expect((await ai.search('video', 'https://huggingface.co/a/b'))[0]!.id).toBe('a/b');
  });
  it('takes a reader for any company', async () => {
    net({
      [`${HUB}/models/`]: () =>
        json({
          inferenceProviderMapping: { acme: { status: 'live', providerId: 'acme/x', task: 'text-to-image' } },
        }),
    });
    inputReaders.acme = async () => [
      { name: 'prompt', kind: 'text', required: true },
      { name: 'mood', kind: 'text', choices: ['calm', 'loud'] },
    ];
    const ai = createInference({ connections: { service: 'huggingface', models: { image: ['a/b'] } } });
    await ai.ready;
    expect(ai.form('image').mood!.enum).toEqual(['calm', 'loud']);
    expect(await ai.hosts('huggingface', 'image')).toEqual({
      now: null,
      all: [{ id: 'acme', label: 'acme' }],
    });
    delete inputReaders.acme;
  });
  it('recommends something for every job of every service', async () => {
    const { MODELS, purposesOf } = await import('../../src/ai');
    for (const s of ['openai', 'anthropic', 'gemini', 'huggingface', 'openrouter'] as const) {
      for (const p of purposesOf(s)) {
        const x = MODELS.services[s]?.[p] ?? [];
        const l = Array.isArray(x) ? x : x.models;
        expect(l.filter((m) => !m.soon).length, `${s} ${p}`).toBeGreaterThan(0);
      }
    }
  });
});
