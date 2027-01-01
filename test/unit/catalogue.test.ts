import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forget } from '../../src/ai/registry/catalogue';
import { cloudProviders, type Connection, described } from '../../src/ai/services/cloud';
import type { Provider } from '../../src/ai/providers';

const json = (d: unknown): Response =>
  new Response(JSON.stringify(d), { headers: { 'content-type': 'application/json' } });
const calls: { url: string; body: any; auth: string | null }[] = [];
const set = (...values: string[]) => ({ type: 'enum', values });
const upTo = (max: number) => ({ type: 'range', min: 0, max });
const IMAGES = [
  {
    id: 'openai/gpt-image-9',
    supported_parameters: {
      aspect_ratio: set('1:1', '3:2', 'auto'),
      quality: set('auto', 'low', 'max'),
      background: set('auto', 'transparent'),
      input_references: upTo(12),
    },
  },
  {
    id: 'google/gemini-nano-banana-9',
    supported_parameters: {
      aspect_ratio: set('1:1', '21:9', '1:8'),
      resolution: set('1K', '8K'),
      background: set('auto', 'transparent', 'opaque'),
      input_references: upTo(14),
    },
  },
];
const VIDEOS = [
  {
    id: 'google/gemini-omni-9',
    supported_durations: [3, 4, 20],
    supported_resolutions: ['720p', '4K'],
    supported_aspect_ratios: ['16:9', '9:16'],
    supported_frame_images: ['first_frame', 'last_frame'],
  },
  {
    id: 'x/film',
    supported_durations: [-1, 5, 6],
    supported_resolutions: ['720p', '2K'],
    supported_qualities: ['low', 'high'],
    supported_aspect_ratios: ['21:9', '1:1'],
    supported_frame_images: ['first_frame', 'last_frame'],
  },
];
function net(more: Record<string, (b: any) => Response> = {}): void {
  const routes: Record<string, (b: any) => Response> = {
    'https://openrouter.ai/api/v1/images/models': () => json({ data: IMAGES }),
    'https://openrouter.ai/api/v1/videos/models': () => json({ data: VIDEOS }),
    ...more,
  };
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (u: unknown, init: RequestInit = {}) => {
      const url = String((u as Request)?.url ?? u);
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      calls.push({ url, body, auth: new Headers(init.headers).get('authorization') });
      const k = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((r) => url.startsWith(r));
      if (!k) {
        throw new TypeError(`nobody at ${url}`);
      }
      return routes[k]!(body);
    }),
  );
}
const of = async (c: Connection, type: string): Promise<Provider> =>
  ([cloudProviders((await described(c)) ?? c)[type]].flat() as Provider[])[0]!;
const ctx = { signal: new AbortController().signal, progress: () => {}, type: '', provider: '' };
const PIC = { uri: '', blob: new Blob(['x'], { type: 'image/png' }) };
const ids = (f: any): unknown[] => f.enum.map((x: any) => x.id ?? x);
beforeEach(forget);
afterEach(() => vi.unstubAllGlobals());

describe('What the closed models take', () => {
  it('OpenAI: as many pictures and the settings a model has now', async () => {
    net();
    const p = (
      await of({ service: 'openai', apiKey: 'sk', models: { imageEdit: ['gpt-image-9'] } }, 'image-edit')
    ).inputs as any;
    expect(p.references.maxItems).toBe(11);
    expect(p.quality.default).toBe('auto');
    expect(ids(p.quality)).toEqual(['auto', 'low', 'max']);
    expect(ids(p.background)).toEqual(['auto', 'transparent']);
    expect(calls.every((c) => c.auth === null)).toBe(true);
  });
  it('Google: shapes and resolutions, sent where it wants them', async () => {
    net({
      'https://generativelanguage.googleapis.com/': () =>
        json({
          candidates: [
            {
              content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'QUJD' } }] },
              finishReason: 'STOP',
            },
          ],
        }),
    });
    const p = await of(
      { service: 'gemini', apiKey: 'k', models: { image: ['gemini-nano-banana-9'] } },
      'text-to-image',
    );
    const f = p.inputs as any;
    expect(ids(f.ratio)).toEqual(['auto', '21:9', '1:1', '1:8']);
    expect(f.resolution.enum).toEqual(['1K', '8K']);
    expect(f.references.maxItems).toBe(14);
    await p.run!(
      { prompt: 'A cat', ratio: '21:9', resolution: '8K', background: 'transparent' } as never,
      ctx,
    );
    expect(calls.at(-1)!.body.generationConfig.imageConfig).toEqual({
      aspectRatio: '21:9',
      imageSize: '8K',
      background: 'TRANSPARENT',
    });
    const film = (
      await of({ service: 'gemini', apiKey: 'k', models: { video: ['gemini-omni-9'] } }, 'text-to-video')
    ).inputs as any;
    expect(ids(film.duration)).toEqual([3, 4, 20]);
    expect(film.resolution.enum).toEqual(['720p', '4K']);
  });
  it('OpenRouter: everything it lists, and both frames', async () => {
    net({
      'https://openrouter.ai/api/v1/videos': () => json({ id: 'j', status: 'completed', polling_url: '/x' }),
      'https://openrouter.ai/api/v1/videos/j': () =>
        json({
          id: 'j',
          status: 'completed',
          polling_url: '/x',
          unsigned_urls: ['https://openrouter.ai/api/v1/videos/j/content'],
        }),
      'https://openrouter.ai/api/v1/videos/j/content': () =>
        new Response(new Blob(['film'], { type: 'video/mp4' })),
    });
    const p = await of(
      { service: 'openrouter', apiKey: 'sk-or', models: { videoFromImage: ['x/film'] } },
      'image-to-video',
    );
    const f = p.inputs as any;
    expect(f.last).toBeTruthy();
    expect(ids(f.duration)).toEqual([5, 6]);
    expect(f.quality.enum).toEqual(['low', 'high']);
    await p.run!(
      { image: PIC, last: PIC, prompt: 'Rain', duration: 6, resolution: '2K', quality: 'high' } as never,
      ctx,
    );
    const sent = calls.find((c) => c.body?.model)!.body;
    expect(sent).toMatchObject({ model: 'x/film', duration: 6, resolution: '2K', quality: 'high' });
    expect(sent.frame_images.map((x: any) => x.frame_type)).toEqual(['first_frame', 'last_frame']);
  });
  it('keeps what the list of recommended models says when nobody can be asked', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    expect(
      ((await of({ service: 'openai', apiKey: 'sk' }, 'image-edit')).inputs as any).references.maxItems,
    ).toBe(15);
  });
});
