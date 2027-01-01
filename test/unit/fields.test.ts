import { afterEach, describe, expect, it, vi } from 'vitest';
import MARKDOWN from '../fixtures/markdown.json';
import OPENAPI from '../fixtures/openapi.json';
import { cloudProviders, CLOUDS, type Connection, described } from '../../src/ai/services/cloud';
import { certainty, formOf, sent, type Takes, takesOf } from '../../src/ai/registry/model-inputs';
import { fromMarkdown, fromOpenAPI, fromSpace } from '../../src/ai/registry/input-readers';
import { describeModel } from '../../src/ai/services/huggingface';
import type { Provider, RunContext } from '../../src/ai/providers';
import { describeSpace } from '../../src/ai/services/huggingface-spaces';

const json = (d: unknown, status = 200): Response =>
  new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
const calls: { url: string; method: string; body: any; auth: string | null }[] = [];
function net(routes: Record<string, (body: any, url: string) => Response>): void {
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (u: string | URL | Request, init: RequestInit = {}) => {
      const url = String(u instanceof Request ? u.url : u);
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      calls.push({
        url,
        method: init.method ?? 'GET',
        body,
        auth: new Headers(u instanceof Request ? u.headers : init.headers).get('authorization'),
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
afterEach(() => vi.unstubAllGlobals());
const d = (at: keyof typeof OPENAPI, task: string): Takes => ({
  by: 'fal-ai',
  at,
  task,
  fields: fromOpenAPI(OPENAPI[at]),
});
const H3 = d('minimax/h3/image-to-video', 'image-text-to-video');
const pic = (s: string) => ({ uri: s });
const as = async (m: any): Promise<string> => `<${m.uri}>`;
const part = (parameter_name: string, component: string, more: object = {}) => ({
  parameter_name,
  label: parameter_name,
  component,
  parameter_has_default: true,
  parameter_default: null,
  type: {},
  python_type: { type: '', description: '' },
  ...more,
});
const SPACE = {
  named_endpoints: {
    '/fill': { parameters: [part('prompt', 'Textbox')], returns: [{ component: 'Textbox' }] },
    '/generate': {
      parameters: [
        part('prompt', 'Textbox', { parameter_default: 'An example' }),
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => part(`image_${n}`, 'Image')),
        part('audio_path', 'Audio'),
        part('video_path', 'Video', {
          python_type: { type: 'dict(video: filepath, subtitles: filepath | None)' },
        }),
        part('canvas', 'Dropdown', {
          type: { type: 'string', enum: ['960x544 · 16:9 fast', '544x960 · 9:16 fast'] },
          parameter_default: '960x544 · 16:9 fast',
        }),
        part('duration', 'Slider', {
          type: { type: 'number', description: 'numeric value between 2 and 14' },
          parameter_default: 5,
        }),
        part('strength', 'Slider', {
          type: { type: 'number', description: 'numeric value between 0 and 1' },
          parameter_default: 1,
        }),
        part('upsample', 'Checkbox', { parameter_default: false }),
      ],
      returns: [{ component: 'Video' }, { component: 'Textbox' }],
    },
  },
};

describe('forms from descriptions', () => {
  it('asks for what a model takes, with its limits', () => {
    const f = formOf('image-to-video', H3);
    expect(Object.keys(f)).toEqual([
      'prompt',
      'image',
      'last',
      'duration',
      'resolution',
      'seed',
      'prompt_expansion_mode',
      'target_audio_url',
    ]);
    expect(f.image).toMatchObject({ type: 'media', accept: 'image', required: true });
    expect(f.duration).toMatchObject({ type: 'integer', minimum: 5, maximum: 15, default: 5 });
    expect(f.prompt_expansion_mode!.enum).toHaveLength(4);
    expect(f.resolution!.enum).toEqual(['480P', '768P', '2K', '4K']);
    expect(f.target_audio_url).toMatchObject({ type: 'media', accept: 'audio', title: 'Target audio' });
    expect(formOf('text-to-video', H3).image).toMatchObject({ title: 'First frame', required: false });
  });
  it('knows how many pictures each model takes', () => {
    const many = (at: keyof typeof OPENAPI) => formOf('image-edit', d(at, 'image-to-image'));
    expect(many('blackforestlabs/flux-3/klein/edit-image').references).toMatchObject({
      type: 'array',
      maxItems: 9,
    });
    expect(many('fal-ai/flux-2/edit').references).toMatchObject({ maxItems: 3 });
    expect(Object.keys(many('fal-ai/flux-2/edit'))).toEqual([
      'prompt',
      'image',
      'references',
      'guidance_scale',
      'num_inference_steps',
      'image_size',
      'seed',
    ]);
    expect(many('fal-ai/flux-2/edit').image_size!.enum![5]).toEqual({
      id: 'landscape_16_9',
      label: 'Landscape 16:9',
    });
  });
  it('sends what was filled in under the model’s own names', async () => {
    expect(
      await sent(
        'image-to-video',
        H3,
        { prompt: 'Rain', image: pic('a'), last: pic('b'), duration: 8, target_audio_url: pic('c') },
        as,
      ),
    ).toEqual({
      prompt: 'Rain',
      image_url: '<a>',
      end_image_url: '<b>',
      duration: 8,
      target_audio_url: '<c>',
    });
    expect(
      await sent(
        'image-edit',
        d('fal-ai/flux-2/edit', 'image-to-image'),
        { prompt: 'Night', image: pic('a'), references: [pic('b'), pic('c')] },
        as,
      ),
    ).toEqual({ prompt: 'Night', image_urls: ['<a>', '<b>', '<c>'] });
  });
  it('reads a Space, and folds its numbered boxes into one list', async () => {
    const f = fromSpace(SPACE).find((x) => x.at === '/generate')!;
    const s: Takes = { by: 'space', at: f.at, fields: f.fields };
    const form = formOf('text-to-video', s);
    expect(f.gives).toEqual(['video']);
    expect(Object.keys(form)).toEqual([
      'prompt',
      'references',
      'audio_path',
      'video_path',
      'canvas',
      'duration',
      'strength',
      'upsample',
    ]);
    expect(form.references).toMatchObject({ maxItems: 9, title: 'Reference images' });
    expect(form.prompt!.default).toBeUndefined();
    expect(form.duration).toMatchObject({ type: 'integer', minimum: 2, maximum: 14 });
    expect(form.strength!.type).toBe('number');
    expect(form.canvas!.enum).toHaveLength(2);
    const body = await sent(
      'text-to-video',
      s,
      { prompt: 'Go', references: [pic('a'), pic('b')], video_path: pic('v') },
      as,
      true,
    );
    expect(body).toMatchObject({
      image_1: '<a>',
      image_2: '<b>',
      image_3: null,
      video_path: { video: '<v>' },
      audio_path: null,
    });
    const from = formOf('image-to-video', s);
    expect(from.image!.required).toBe(true);
    expect(from.references!.maxItems).toBe(8);
  });
});
const wave = (at: keyof typeof MARKDOWN, task = 'image-to-video'): Takes => ({
  by: 'wavespeed',
  at,
  task,
  fields: fromMarkdown(MARKDOWN[at]),
});
describe('descriptions written for machines to read', () => {
  it('reads limits, choices and lists', () => {
    const f = formOf('image-to-video', wave('wavespeed-ai/minimax-h3/image-to-video-lora'));
    expect(Object.keys(f)).toEqual(['prompt', 'image', 'last', 'resolution', 'duration', 'seed']);
    expect(f.resolution).toMatchObject({ default: '768p', enum: ['480p', '540p', '768p', '1080p'] });
    expect(f.duration!.enum![0]).toEqual({ id: 3, label: '3 s' });
    expect(f.duration!.enum).toHaveLength(13);
    expect(f.duration!.default).toBe(5);
    expect(formOf('text-to-video', wave('wavespeed-ai/minimax-h3/text-to-video-lora')).ratio!.enum).toContain(
      '21:9',
    );
    for (const at of ['wavespeed-ai/qwen-image/edit-2511', 'wavespeed-ai/flux-2-klein-9b/edit'] as const) {
      const e = formOf('image-edit', wave(at));
      expect(e.references!.maxItems).toBe(2);
      expect(e.size!.enum).toHaveLength(5);
    }
    expect(formOf('image-edit', wave('wavespeed-ai/qwen-image/edit-2511')).size!.enum![0]).toEqual({
      id: '1536*864',
      label: '1536 × 864',
    });
  });
  it('reads the short kind too', () => {
    const d: Takes = {
      by: 'replicate',
      at: 'x',
      fields: fromMarkdown(
        '# A model\n\n## Model inputs\n\n- prompt (required): Text prompt for image generation. (string)\n- images (optional): Pictures. Maximum 5 images. Must be jpeg, png, gif, or webp (array)\n- seed (optional): Random seed. Set for reproducible generation (integer)\n- output_quality (optional): 0 to 100 (integer)\n- cfg (optional): From 0 to 20 (number)\n\n## Model output schema\n\n- nothing (required): x (string)\n',
      ),
    };
    const f = formOf('image-edit', d);
    expect(Object.keys(f)).toEqual(['prompt', 'image', 'references', 'seed', 'cfg']);
    expect(f.references!.maxItems).toBe(4);
    expect(f.cfg).toMatchObject({ minimum: 0, maximum: 20 });
  });
});
describe('what a form can’t show, what nobody knows, and what is wrong', () => {
  const read = (properties: object, required: string[] = []) =>
    ({
      by: 'fal-ai',
      at: 'x',
      fields: fromOpenAPI({ components: { schemas: { Input: { properties, required } } } }),
    }) as Takes;
  const thing = { type: 'array', items: { type: 'object', properties: { path: { type: 'string' } } } };
  const text = { type: 'string' };
  it('keeps a setting no control fits, and says so', () => {
    const t = read({ prompt: text, loras: thing, sync_mode: { type: 'boolean' } }, ['prompt']);
    expect(Object.keys(formOf('text-to-image', t))).toEqual(['prompt']);
    expect(certainty(t)).toEqual({ sure: true, left: ['Loras'] });
  });
  it('asks for it as JSON when the model can’t do without', async () => {
    const t = read({ prompt: text, shots: thing }, ['prompt', 'shots']);
    const f = formOf('text-to-video', t);
    expect(f.shots).toMatchObject({ type: 'json', required: true });
    expect(certainty(t).left).toEqual([]);
    expect(await sent('text-to-video', t, { prompt: 'Go', shots: [{ path: 'a' }] }, as)).toEqual({
      prompt: 'Go',
      shots: [{ path: 'a' }],
    });
  });
  it('shows a list of words or numbers as a list', async () => {
    const t = read({ prompt: text, tags: { type: 'array', items: { type: 'string' }, maxItems: 4 } });
    expect(formOf('text-to-image', t).tags).toMatchObject({
      type: 'array',
      maxItems: 4,
      items: { type: 'string' },
    });
    expect(await sent('text-to-image', t, { tags: ['a', 'b'] }, as)).toEqual({ tags: ['a', 'b'] });
  });
  it('says when the settings are only what is usual', () => {
    expect(certainty(takesOf('text-to-image', {}))).toEqual({ sure: false, left: [] });
    expect(takesOf('text-to-image', { fields: { quality: { choices: ['low', 'high'] } } })).toMatchObject({
      by: 'list',
      fields: [{ name: 'prompt' }, { name: 'ratio' }, { name: 'quality', kind: 'text' }],
    });
  });
  it('puts right what a model has wrong about itself', () => {
    const t = takesOf('image-to-video', {
      takes: H3,
      fix: {
        duration: { choices: [5, 10] },
        target_audio_url: null,
        motion: { kind: 'number', minimum: 0, maximum: 1 },
      },
    });
    const f = formOf('image-to-video', t);
    expect(f.duration!.enum).toHaveLength(2);
    expect(f.target_audio_url).toBeUndefined();
    expect(f.motion).toMatchObject({ type: 'number', maximum: 1 });
    expect(H3.fields.some((x) => x.name === 'target_audio_url')).toBe(true);
  });
  it('takes corrections from the list as it is now, over what was kept with the connection', () => {
    const kept: Connection = {
      service: 'huggingface',
      models: { video: [{ id: 'a/film:fal-ai', label: 'Film', takes: H3, fix: { duration: null } }] },
    };
    const p = (
      [
        cloudProviders(kept, {
          services: { huggingface: { video: [{ id: 'a/film', fix: { duration: { choices: [6] } } }] } },
        })['text-to-video'],
      ].flat() as Provider[]
    )[0]!;
    expect((p.inputs as any).duration.enum).toEqual([{ id: 6, label: '6 s' }]);
    expect(p.takes!.by).toBe('fal-ai');
  });
  it('doesn’t claim to know what is behind a gateway', () => {
    const p = (
      [
        cloudProviders({
          service: 'litellm',
          baseURL: 'https://llm.test',
          models: { image: ['any'], chat: ['c'] },
        })['text-to-image'],
      ].flat() as Provider[]
    )[0]!;
    expect(certainty(p.takes!).sure).toBe(false);
  });
});
describe('Hugging Face, by description', () => {
  const HUB = 'https://huggingface.co/api';
  const c = (models: Connection['models']): Connection => ({
    service: 'huggingface',
    apiKey: 'hf_1',
    models,
  });
  const ctx = (): RunContext => ({
    signal: new AbortController().signal,
    progress: () => {},
    type: '',
    provider: '',
  });
  const live = {
    [`${HUB}/models/MiniMaxAI/MiniMax-H3`]: () =>
      json({
        inferenceProviderMapping: {
          wavespeed: { status: 'live', providerId: 'w/h3', task: 'image-text-to-video' },
          'fal-ai': { status: 'live', providerId: 'minimax/h3/image-to-video', task: 'image-text-to-video' },
        },
      }),
    'https://api.fal.ai/v1/models?endpoint_id=minimax%2Fh3%2Fimage-to-video': () =>
      json({ models: [{ openapi: OPENAPI['minimax/h3/image-to-video'] }] }),
  };
  it('learns a model’s form, and runs it through the router with the one key', async () => {
    net({
      ...live,
      'https://router.huggingface.co/fal-ai/minimax/h3/image-to-video': (_, url) =>
        url.includes('/requests/')
          ? json(
              url.includes('/status')
                ? { status: 'COMPLETED' }
                : { video: { url: 'https://cdn.test/v.mp4' } },
            )
          : json({
              request_id: 'r1',
              status: 'IN_QUEUE',
              response_url: 'https://queue.fal.run/minimax/h3/image-to-video/requests/r1',
            }),
      'https://cdn.test/v.mp4': () => new Response(new Blob(['film'], { type: 'video/mp4' })),
    });
    const got = (await described(c({ videoFromImage: ['MiniMaxAI/MiniMax-H3'] })))!;
    const p = ([cloudProviders(got)['image-to-video']].flat() as Provider[])[0]!;
    expect(Object.keys(p.inputs!)).toContain('target_audio_url');
    expect(calls.filter((x) => x.url.includes('api.fal.ai')).every((x) => x.auth === null)).toBe(true);
    const image = { uri: '', blob: new Blob(['x'], { type: 'image/png' }) };
    const r = await p.run!(
      { image, last: image, prompt: 'Rain', duration: 8, resolution: '768P' } as never,
      ctx(),
    );
    expect(await r.outputs![0]!.blob!.text()).toBe('film');
    const post = calls.find((x) => x.method === 'POST')!;
    expect(post.url).toContain('router.huggingface.co');
    expect(post.auth).toBe('Bearer hf_1');
    expect(post.body).toEqual({
      prompt: 'Rain',
      image_url: 'data:image/png;base64,eA==',
      end_image_url: 'data:image/png;base64,eA==',
      duration: 8,
      resolution: '768P',
    });
    expect(await described(got)).toBeNull();
  });
  it('keeps a trained style, and has the company that was asked for run it', async () => {
    const doors = {
      inferenceProviderMapping: {
        'fal-ai': { status: 'live', providerId: 'minimax/h3/image-to-video', task: 'image-to-video' },
        wavespeed: {
          status: 'live',
          providerId: 'wavespeed-ai/minimax-h3/image-to-video-lora',
          task: 'image-to-video',
          adapter: 'lora',
          adapterWeightsPath: 'x.safetensors',
        },
      },
    };
    net({
      [`${HUB}/models/some/style`]: () => json(doors),
      'https://api.fal.ai/': () => json({ models: [{ openapi: OPENAPI['minimax/h3/image-to-video'] }] }),
      'https://wavespeed.ai/models/': () =>
        new Response(MARKDOWN['wavespeed-ai/minimax-h3/image-to-video-lora']),
      'https://router.huggingface.co/wavespeed/api/v3/models': () => json({ error: 'no' }, 404),
      'https://router.huggingface.co/wavespeed/api/v3/wavespeed-ai/minimax-h3/image-to-video-lora': () =>
        json({ data: { urls: { get: 'https://api.wavespeed.ai/api/v3/predictions/1/result' } } }),
      'https://router.huggingface.co/wavespeed/api/v3/predictions/1/result': () =>
        json({ data: { status: 'completed', outputs: ['https://cdn.test/v.mp4'] } }),
      'https://cdn.test/v.mp4': () => new Response(new Blob(['film'], { type: 'video/mp4' })),
    });
    expect((await describeModel('some/style', 'videoFromImage', c({})))!.by).toBe('fal-ai');
    const got = (await described(c({ videoFromImage: ['some/style:wavespeed'] })))!;
    const p = ([cloudProviders(got)['image-to-video']].flat() as Provider[])[0]!;
    expect(p.description).toContain('run by WaveSpeed');
    expect((p.inputs as any).duration).toMatchObject({ default: 5 });
    const r = await p.run!(
      {
        image: { uri: '', blob: new Blob(['x'], { type: 'image/png' }) },
        prompt: 'Rain',
        duration: 3,
      } as never,
      ctx(),
    );
    expect(await r.outputs![0]!.blob!.text()).toBe('film');
    const post = calls.find((x) => x.method === 'POST')!;
    expect(post.auth).toBe('Bearer hf_1');
    expect(post.body).toEqual({
      prompt: 'Rain',
      image: 'eA==',
      duration: 3,
      loras: [{ path: 'some/style', scale: 1 }],
    });
  });
  it('gives models of companies that publish nothing the usual settings', async () => {
    const f = ([cloudProviders(c({ image: ['a/b'] }))['text-to-image']].flat() as Provider[])[0]!;
    expect(Object.keys(f.inputs!)).toEqual(
      expect.arrayContaining([
        'prompt',
        'ratio',
        'negative_prompt',
        'guidance_scale',
        'num_inference_steps',
        'seed',
      ]),
    );
  });
  it('asks WaveSpeed and Replicate by way of the router, which a page may do', async () => {
    const door = (by: string, at: string, task: string) => () =>
      json({ inferenceProviderMapping: { [by]: { status: 'live', providerId: at, task } } });
    const R = 'https://router.huggingface.co';
    net({
      [`${HUB}/models/a/film`]: door('wavespeed', 'w/film', 'image-to-video'),
      [`${HUB}/models/a/edit`]: door('wavespeed', 'w/edit', 'image-to-image'),
      [`${HUB}/models/a/pic`]: door('replicate', 'r/pic', 'image-to-image'),
      [`${R}/wavespeed/api/v3/models`]: () =>
        json({
          data: [
            {
              model_id: 'w/film',
              api_schema: {
                api_schemas: [
                  {
                    type: 'model_run',
                    request_schema: {
                      properties: {
                        prompt: { type: 'string', description: 'What happens' },
                        image: { type: 'string' },
                        duration: { type: 'integer', enum: [5, 10], default: 5 },
                      },
                      required: ['prompt', 'image'],
                    },
                  },
                ],
              },
            },
            {
              model_id: 'w/edit',
              api_schema: {
                api_schemas: [
                  {
                    request_schema: {
                      properties: {
                        prompt: { type: 'string' },
                        images: { type: 'array', items: { type: 'string' }, maxItems: 3 },
                        size: { type: 'string', minimum: 256, maximum: 1536 },
                      },
                      required: ['prompt', 'images'],
                    },
                  },
                ],
              },
            },
          ],
        }),
      [`${R}/replicate/v1/models/r/pic`]: () =>
        json({
          latest_version: {
            openapi_schema: {
              components: {
                schemas: {
                  aspect: { type: 'string', enum: ['1:1', '16:9'] },
                  Input: {
                    type: 'object',
                    required: ['prompt'],
                    properties: {
                      aspect_ratio: {
                        allOf: [{ $ref: '#/components/schemas/aspect' }],
                        default: '1:1',
                        'x-order': 2,
                      },
                      images: {
                        type: 'array',
                        items: { type: 'string', format: 'uri' },
                        description: 'Maximum 5 images',
                        'x-order': 1,
                      },
                      prompt: { type: 'string', 'x-order': 0 },
                    },
                  },
                },
              },
            },
          },
        }),
    });
    const film = (await describeModel('a/film', 'videoFromImage', c({})))!;
    expect(formOf('image-to-video', film).duration!.enum).toEqual([
      { id: 5, label: '5 s' },
      { id: 10, label: '10 s' },
    ]);
    const edit = formOf('image-edit', (await describeModel('a/edit', 'imageEdit', c({})))!);
    expect(edit.references!.maxItems).toBe(2);
    expect(edit.size!.enum).toHaveLength(5);
    expect(edit.size!.minimum).toBeUndefined();
    const pic = formOf('image-edit', (await describeModel('a/pic', 'imageEdit', c({})))!);
    expect(Object.keys(pic)).toEqual(['prompt', 'image', 'references', 'aspect_ratio']);
    expect(pic.aspect_ratio!.enum).toEqual(['1:1', '16:9']);
    expect(pic.references!.maxItems).toBe(4);
    const asked = calls.filter((x) => x.url.startsWith(R));
    expect(asked).toHaveLength(2);
    expect(asked.every((x) => x.auth === 'Bearer hf_1')).toBe(true);
    expect(calls.some((x) => /wavespeed\.ai|replicate\.com/.test(x.url))).toBe(false);
  });
  it('makes do with the usual form when nobody answers', async () => {
    net({});
    expect(await described(c({ video: ['MiniMaxAI/MiniMax-H3'] }))).toBeNull();
    expect(
      Object.keys(
        ([cloudProviders(c({ video: ['MiniMaxAI/MiniMax-H3'] }))['text-to-video']].flat() as Provider[])[0]!
          .inputs!,
      ),
    ).toContain('prompt');
  });
  it('takes a link to a model or a Space', () => {
    const n = CLOUDS.huggingface.named!;
    expect(n('https://huggingface.co/spaces/a/b?x=1')).toBe('spaces/a/b');
    expect(n(' https://huggingface.co/a/b-1.5/ ')).toBe('a/b-1.5');
    expect(n('a/b')).toBe('a/b');
    expect(n('a/b:wavespeed')).toBe('a/b:wavespeed');
    for (const x of [
      'a cat',
      'https://huggingface.co/datasets/a/b',
      'https://evil.test/a/b',
      'spaces/a',
      'a/../b',
    ]) {
      expect(n(x)).toBeNull();
    }
  });
  it('never shows the key to a Space', async () => {
    net({
      [`${HUB}/spaces/a/b`]: () => json({ host: 'https://a-b.hf.space', runtime: { stage: 'RUNNING' } }),
      [`${HUB}/spaces/a/b/jwt`]: () => json({ token: 'pass-1' }),
      'https://a-b.hf.space/gradio_api/info': () => json(SPACE),
    });
    expect((await describeSpace('spaces/a/b', 'video', c({})))!.at).toBe('/generate');
    expect(await describeSpace('spaces/a/b', 'music', c({}))).toBeUndefined();
    const there = calls.filter((x) => x.url.startsWith('https://a-b.hf.space'));
    expect(there.length).toBeGreaterThan(0);
    expect(
      there.every((x) => x.auth === null && x.url.includes('__sign=pass-1') && !x.url.includes('hf_1')),
    ).toBe(true);
    net({
      [`${HUB}/spaces/a/b`]: () => json({ host: 'https://a-b.hf.space', runtime: { stage: 'PAUSED' } }),
      [`${HUB}/spaces/a/b/jwt`]: () => json({}, 403),
    });
    await expect(describeSpace('spaces/a/b', 'video', c({}))).rejects.toThrow('paused');
  });
});
