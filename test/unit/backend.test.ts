import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { Agent } from '../../src/ai/agent/agent';
import { ToolHost } from '../../src/scene/agent/tools';
import { builtinCommands } from '../../src/scene/commands';
import { createSceneCommands } from '../../src/scene/command-context';
import { CreativeEngine } from '../../src/engine.entry';
import { Edits } from '../../src/scene/edits';
import { Generator } from '../../src/scene/generation';
import { callEndpoint } from '../../src/ai/endpoint';
import { ProviderError } from '../../src/core/http';
import { checkInput, defaultsOf, toJsonSchema } from '../../src/core/schema/fields';
import { Providers, type Provider } from '../../src/ai/providers';
import { defineProvider } from '../../src/ai/providers';
import { modelTypes } from '../../src/ai/model-types';
import { fromZod, maskInput, mediaInput } from '../../src/core/schema/zod';
import { createHandler, type HandlerOptions, toNode } from '../../src/server/server';
import { connectBackend } from '../../src/server/client';
import { sceneDocument } from '../../src/scene/scene-document';
import { Project } from '../../src/storage/project';
import type { ProjectStore } from '../../src/storage/storage';
import type { SyncMessage } from '../../src/scene/collaboration/collaboration';
import { Sync } from '../../src/scene/collaboration/sync';
import { checkProvider, scriptedModel } from '../../src/testing';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = { prompt: { type: 'string', title: 'Prompt', required: true } } as const;
async function setup() {
  const engine = await CreativeEngine.init();
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  const edits = new Edits(engine);
  const commands = createSceneCommands(engine, edits);
  const providers = new Providers();
  const generator = new Generator(engine, edits, providers, () => null);
  commands.register(builtinCommands());
  return {
    engine,
    edits,
    commands,
    providers,
    generator,
    tools: new ToolHost(engine, commands, providers, generator),
    page: engine.scene.getCurrentPage()!,
  };
}
const png = { mimeType: 'image/png', width: 640, height: 360 };

describe('jobs', () => {
  const make = (p: Partial<Provider>): Providers => {
    const all = new Providers();
    all.register('text-to-image', { id: 'a', inputs: text, ...p });
    return all;
  };
  it('reports progress and finishes', async () => {
    const all = make({
      run: async (_, { progress }) => {
        progress(0.5, 'Half');
        await wait(1);
        return { outputs: [{ uri: 'x.png' }] };
      },
    });
    const seen: unknown[] = [];
    const job = all.run('text-to-image', { prompt: 'x' });
    all.onChange(() => seen.push([job.status, job.progress]));
    expect((await job.done).outputs![0]!.uri).toBe('x.png');
    await wait(0);
    expect(seen).toContainEqual(['running', 0.5]);
    expect(seen.at(-1)).toEqual(['done', 1]);
  });
  it('cancels a provider that ignores the signal', async () => {
    const job = make({ run: () => new Promise(() => {}) }).run('text-to-image', { prompt: 'x' });
    await wait(5);
    job.cancel();
    await expect(job.done).rejects.toThrow('Cancelled');
    await wait(0);
    expect(job.status).toBe('cancelled');
  });
  it('retries passing failures only, and can be retried by hand', async () => {
    let n = 0;
    const all = make({
      run: async () => {
        if (++n < 3) {
          throw new ProviderError('busy', { retryable: true, retryAfter: 1 });
        }
        return { outputs: [] };
      },
    });
    await all.run('text-to-image', { prompt: 'x' }).done;
    expect(n).toBe(3);
    const bad = make({
      run: async () => {
        n++;
        throw new ProviderError('no');
      },
    });
    const job = bad.run('text-to-image', { prompt: 'x' });
    await expect(job.done).rejects.toThrow('no');
    expect(n).toBe(4);
    await expect(job.retry().done).rejects.toThrow('no');
    expect(n).toBe(5);
  });
  it('limits how many run at once, and frees the slot when a waiting one is cancelled', async () => {
    let now = 0;
    let most = 0;
    const all = make({
      concurrency: 2,
      run: async () => {
        most = Math.max(most, ++now);
        await wait(8);
        now--;
        return {};
      },
    });
    const jobs = Array.from({ length: 6 }, () => all.run('text-to-image', { prompt: 'x' }));
    jobs[4]!.cancel();
    const r = await Promise.allSettled(jobs.map((j) => j.done));
    expect(most).toBe(2);
    expect(r.map((x) => x.status)).toEqual([
      'fulfilled',
      'fulfilled',
      'fulfilled',
      'fulfilled',
      'rejected',
      'fulfilled',
    ]);
  });
  it('checks inputs, limits, timeouts and permission before spending', async () => {
    let runs = 0;
    const all = make({
      limits: { maxDuration: 5 },
      timeout: 0.02,
      inputs: { ...text, clip: { type: 'media', accept: 'video' } },
      run: async () => {
        runs++;
        await wait(100);
        return {};
      },
    });
    expect(() => all.run('text-to-image', {})).toThrow('Prompt is needed');
    await expect(
      all.run('text-to-image', { prompt: 'x', clip: { uri: 'https://x/a.mp4', duration: 9 } }).done,
    ).rejects.toThrow('up to 5 seconds');
    all.hooks.allow = () => 'Out of credits';
    await expect(all.run('text-to-image', { prompt: 'x' }).done).rejects.toThrow('Out of credits');
    expect(runs).toBe(0);
    all.hooks.allow = undefined;
    await expect(all.run('text-to-image', { prompt: 'x' }).done).rejects.toThrow('longer than');
    all.allowed = () => false;
    expect(() => all.run('text-to-image', { prompt: 'x' })).toThrow('access');
  });
  it('swaps providers at runtime and falls back to the host’s queue', async () => {
    const all = make({ run: () => ({ text: 'one' }) });
    const off = all.register('text-to-image', { id: 'a', inputs: text }); // Same id: replaces.
    all.hooks.runner = async (r) => ({ text: `queued ${r.type}` });
    expect((await all.run('text-to-image', { prompt: 'x' }).done).text).toBe('queued text-to-image');
    off();
    expect(all.has('text-to-image')).toBe(false);
  });
  it('validates every field type', () => {
    const s = {
      n: { type: 'integer', minimum: 1, maximum: 3 },
      e: { type: 'string', enum: ['a', { id: 'b', label: 'B' }], default: 'b' },
      m: { type: 'media', accept: ['image'] },
    } as const;
    expect(checkInput(s as never, {})).toEqual({ e: 'b' });
    for (const bad of [
      { n: 1.5 },
      { n: 4 },
      { e: 'c' },
      { m: 'x' },
      { m: { uri: 'a', mimeType: 'video/mp4' } },
    ]) {
      expect(() => checkInput(s as never, bad)).toThrow();
    }
  });
  it('covers the model types that were asked for', () => {
    const ids = modelTypes().map((t) => t.id);
    for (const id of [
      'llm',
      'speech-to-speech',
      'realtime',
      'text-to-speech',
      'speech-to-text',
      'text-to-image',
      'image-edit',
      'text-to-video',
      'image-to-video',
      'video-edit',
      'video-upscale',
      'text-to-music',
    ]) {
      expect(ids).toContain(id);
    }
  });
});

describe('Zod inputs', () => {
  const inputs = z
    .object({
      prompt: z.string().min(3).meta({ title: 'Prompt', multiline: true }),
      steps: z.int().min(1).max(50).default(20),
      count: z.int().positive().optional(),
      scale: z.union([z.literal(2), z.literal(4)]).default(2),
      style: z
        .enum(['photo', 'ink'])
        .default('photo')
        .meta({ labels: { ink: 'Ink drawing' } }),
      loud: z.boolean(),
      agreed: z.literal(true),
      note: z.string().nullable(),
      ref: mediaInput('image').optional().meta({ title: 'Reference' }),
      area: maskInput('ref').optional(),
      tags: z.array(z.string()).default([]),
      upper: z
        .string()
        .transform((s) => s.toUpperCase())
        .optional(),
    })
    .refine((v) => v.style !== 'ink' || !!v.ref, { path: ['ref'], message: 'Ink needs one' });
  const good = { prompt: 'sea', agreed: true, note: null };
  it('becomes plain fields', () => {
    expect(fromZod(inputs).inputs).toEqual({
      prompt: { type: 'string', title: 'Prompt', multiline: true, required: true },
      steps: { type: 'integer', default: 20, minimum: 1, maximum: 50 },
      count: { type: 'integer', minimum: 1 },
      scale: { type: 'number', default: 2, enum: [2, 4] },
      style: { type: 'string', default: 'photo', enum: ['photo', { id: 'ink', label: 'Ink drawing' }] },
      loud: { type: 'boolean', default: false },
      agreed: { type: 'boolean', const: true, required: true },
      note: { type: 'string', nullable: true },
      ref: { type: 'media', title: 'Reference', accept: 'image' },
      area: { type: 'mask', of: 'ref' },
      tags: { type: 'array', default: [], items: { type: 'string' } },
      upper: { type: 'string' },
    });
  });
  it('types, checks and transforms, and keeps the original values for another run', async () => {
    let got: z.output<typeof inputs> | undefined;
    const all = new Providers();
    all.register(
      'text-to-image',
      defineProvider({
        id: 'z',
        inputs,
        run: (input) => {
          const n: number = input.steps;
          const t: string[] = input.tags;
          void n;
          void t;
          got = input;
          return {};
        },
      }),
    );
    // An empty field is how a form says null, so the key goes missing on the way.
    const job = all.run('text-to-image', { ...good, note: 'n', upper: 'abc' });
    await job.done;
    expect(got).toMatchObject({ steps: 20, tags: [], loud: false, upper: 'ABC' });
    expect(job.input.upper).toBe('abc');
    expect(() => all.run('text-to-image', { ...good, prompt: 'x', note: 'n' })).toThrow('Prompt: ');
    expect(() => all.run('text-to-image', { ...good, note: 'n', style: 'ink' })).toThrow(
      'Reference: Ink needs one',
    );
    await all.run('text-to-image', good).done;
    expect(got!.note).toBeNull();
  });
  it('says what it can’t use', () => {
    expect(() => fromZod(z.string() as never)).toThrow('z.object');
    expect(() =>
      new Providers().register('x', { id: 'a', inputs: { _def: {}, safeParse() {} } as never }),
    ).toThrow('Zod 4');
  });
  const Node: z.ZodType<any> = z.object({
    name: z.string(),
    get children() {
      return z.array(Node).optional();
    },
  });
  const deep = z.object({
    size: z.object({ width: z.int().min(16).default(1280), height: z.int().min(16).default(720) }),
    frame: z.object({ color: z.string() }).optional(),
    scenes: z
      .array(
        z.object({
          prompt: z.string().min(3).meta({ title: 'Prompt' }),
          seconds: z.number().max(10).default(4),
          images: z.array(mediaInput('image')).max(3).default([]),
        }),
      )
      .min(1),
    weights: z.record(z.string(), z.number()).default({}),
    levels: z.record(z.enum(['low', 'high']), z.number()).optional(),
    look: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('preset'), name: z.enum(['noir', 'pop']) }),
      z.object({ kind: z.literal('image'), image: mediaInput('image'), strength: z.number().default(0.5) }),
    ]),
    seed: z.union([z.int(), z.literal('random')]).default('random'),
    both: z
      .object({ a: z.string() })
      .and(z.object({ b: z.number() }))
      .optional(),
    pair: z.tuple([z.number(), z.number()]).optional(),
    extra: z.record(z.string(), z.any()).optional(),
    tree: Node.optional(),
    maybe: z.object({ note: z.string().nullable() }).optional(),
  });
  it('describes lists, objects, choices of shape and the rest, however deep', () => {
    const f = fromZod(deep).inputs;
    expect(f.size).toEqual({
      type: 'object',
      required: true,
      fields: {
        width: { type: 'integer', default: 1280, minimum: 16 },
        height: { type: 'integer', default: 720, minimum: 16 },
      },
    });
    expect(f.scenes).toMatchObject({
      type: 'array',
      required: true,
      minItems: 1,
      items: {
        type: 'object',
        fields: {
          prompt: { type: 'string', required: true },
          images: { type: 'array', maxItems: 3, items: { type: 'media', accept: 'image' } },
        },
      },
    });
    expect(f.weights).toMatchObject({ type: 'record', items: { type: 'number' } });
    expect(Object.keys(f.levels!.fields!)).toEqual(['low', 'high']);
    expect(Object.keys(f.both!.fields!)).toEqual(['a', 'b']);
    expect(f.look!.options!.map((o) => o.label)).toEqual(['Preset', 'Image']);
    expect(f.seed!.type).toBe('union');
    expect([f.pair!.type, f.extra!.type]).toEqual(['json', 'json']);
    expect(f.tree!.fields!.name!.type).toBe('string');
    expect(JSON.stringify(f)).not.toContain('$ref');
    expect(JSON.parse(JSON.stringify(f))).toEqual(f); // It has to survive the trip from the server.
  });
  it('fills in defaults, checks and resolves files at any depth', async () => {
    const { engine, commands, providers, generator } = await setup();
    const clip = await commands.run<number>('clip.media', {
      uri: 'https://x/a.png',
      kind: 'image',
      width: 640,
      height: 360,
    });
    let got: z.output<typeof deep> | undefined;
    let sent = 0;
    providers.register(
      'text-to-image',
      defineProvider({
        id: 'd',
        limits: { mimeTypes: ['image/*'] },
        inputs: deep,
        run: (input) => {
          sent++;
          got = input;
          return { outputs: [{ uri: 'https://x/b.png', ...png }] };
        },
      }),
    );
    const input = {
      scenes: [{ prompt: 'one', images: [String(clip), 'https://x/c.png'] }, { prompt: 'two' }],
      look: { kind: 'image', image: String(clip) },
      maybe: {},
    };
    const g = await generator.start('text-to-image', input);
    await g.done;
    expect(got).toMatchObject({
      size: { width: 1280, height: 720 },
      seed: 'random',
      weights: {},
      maybe: { note: null },
      look: { strength: 0.5, image: { uri: 'https://x/a.png' } },
      scenes: [
        { seconds: 4, images: [{ uri: 'https://x/a.png' }, { uri: 'https://x/c.png' }] },
        { images: [] },
      ],
    });
    await (
      await generator.again(g.clip!, { seed: 7 })
    ).done;
    expect(got!.seed).toBe(7);
    expect(got!.scenes[0]!.images).toHaveLength(2);
    expect(sent).toBe(2);
    const say = async (change: object, words: string): Promise<void> => {
      await expect(
        (async () => (await generator.start('text-to-image', { ...input, ...change })).done)(),
      ).rejects.toThrow(words);
    };
    await say({ scenes: [] }, 'Scenes needs at least 1 entry');
    await say({ scenes: [{ prompt: 'ok!' }, { prompt: 'x' }] }, 'Scene 2, Prompt: ');
    await say({ scenes: [{ prompt: 'one', seconds: 99 }] }, "Scene 1, Seconds can't be above 10");
    await say({ size: { width: 2 } }, "Size, Width can't be below 16");
    await say({ look: { kind: 'image' } }, 'Look, Image is needed');
    await say({ look: { kind: 'nope' } }, 'Look is not valid');
    await say({ weights: { a: 'x' } }, 'Weights, a must be a number');
    await say({ scenes: [{ prompt: 'one', images: ['999'] }] }, 'no clip 999');
    void engine;
  });
  it('gives the assistant the whole shape', () => {
    const s = toJsonSchema(fromZod(deep).inputs) as any;
    expect(s.properties.scenes.items.properties.images.items).toMatchObject({ type: 'string' });
    expect(s.properties.scenes.items.required).toEqual(['prompt']);
    expect(s.properties.look.anyOf[0].properties.kind).toEqual({ const: 'preset' });
    expect(s.properties.weights.additionalProperties).toEqual({ type: 'number' });
    expect(s.properties.pair.prefixItems).toHaveLength(2);
  });
  it('starts a form with something valid, but never checks a consent box', async () => {
    const f = fromZod(
      z.object({
        who: z.object({ agreed: z.literal(true), name: z.string() }),
        pick: z.union([
          z.object({ on: z.literal(true), a: z.string().default('x') }),
          z.object({ on: z.literal(false) }),
        ]),
      }),
    ).inputs;
    expect(defaultsOf(f)).toEqual({ who: {}, pick: { on: true, a: 'x' } });
    expect(() => checkInput(f, { ...defaultsOf(f), who: { name: 'x', agreed: false } })).toThrow(
      'Who, Agreed has to be checked',
    );
    expect(checkInput(f, { who: { name: 'x', agreed: true }, pick: { on: false } }).pick).toEqual({
      on: false,
    });
    expect(
      (
        await checkProvider('text-to-image', {
          id: 's',
          inputs: deep.omit({ scenes: true, look: true }),
          run: () => ({ outputs: [{ uri: 'x', mimeType: 'image/png' }] }),
        })
      ).ok,
    ).toBe(true);
  });
  it('keeps methods that use this, and tells the assistant about lists', async () => {
    const { tools, providers } = await setup();
    class Mine {
      id = 'c';
      key = 'k';
      inputs = z.object({ prompt: z.string(), tags: z.array(z.string()).optional() });
      run() {
        return { text: this.key };
      }
    }
    providers.register('text-to-image', new Mine());
    expect((await providers.run('text-to-image', { prompt: 'x' }).done).text).toBe('k');
    expect(
      Object.keys(
        (tools.tools.find((t) => t.name === 'generate_text_to_image')!.parameters as any).properties,
      ),
    ).toEqual(expect.arrayContaining(['prompt', 'tags']));
  });
});

describe('server and client together', () => {
  let http: Server | null = null;
  const files = new Map<string, Blob>();
  const saved = new Map<string, { id: string; name: string; scene: string; version: string }>();
  const projects = (): ProjectStore => ({
    load: async (id) => {
      const p = saved.get(id);
      if (!p) {
        throw Object.assign(new Error('gone'), { code: 'not_found' });
      }
      return p;
    },
    save: async ({ id = 'p1', name, scene, version }) => {
      const old = saved.get(id);
      if (old && old.version !== version) {
        throw Object.assign(new Error('old'), { code: 'conflict' });
      }
      const next = { id, name, scene, version: String(Number(old?.version ?? 0) + 1) };
      saved.set(id, next);
      return { id, version: next.version };
    },
    list: async () => [...saved.values()].map(({ id, name }) => ({ id, name })),
  });
  async function serve(o: Partial<HandlerOptions>): Promise<string> {
    const handler = createHandler({
      basePath: '/api',
      authorize: (r) => (r.headers.get('x-user') ? { id: r.headers.get('x-user')! } : null),
      ...o,
    });
    http = createServer(toNode(handler));
    await new Promise<void>((ok) => http!.listen(0, '127.0.0.1', ok));
    return `http://127.0.0.1:${(http.address() as { port: number }).port}/api`;
  }
  afterEach(() => {
    http?.closeAllConnections();
    http?.close();
    http = null;
    saved.clear();
    files.clear();
  });
  const headers = { 'x-user': 'ada' };

  it('runs quick jobs, long jobs and streams with the same provider interface', async () => {
    let cancelled = false;
    const url = await serve({
      patience: 30,
      providers: {
        'text-to-image': [
          {
            id: 'fast',
            inputs: text,
            estimate: () => ({ amount: 2, unit: 'credits' }),
            run: async ({ prompt }) => ({ outputs: [{ blob: new Blob([prompt]), mimeType: 'image/png' }] }),
          },
          {
            id: 'slow',
            inputs: text,
            run: async (_, { progress, signal }) => {
              signal.addEventListener('abort', () => {
                cancelled = true;
              });
              progress(0.4, 'Drawing');
              await wait(900);
              return { outputs: [{ uri: 'https://cdn/x.png', mimeType: 'image/png' }] };
            },
          },
        ],
        llm: scriptedModel([{ text: 'Hello there', toolCalls: [{ name: 'look', input: { time: 1 } }] }]),
      },
    });
    const back = await connectBackend(url, { headers });
    const all = new Providers();
    all.register(back.providers);
    expect(all.list('text-to-image').map((p) => p.id)).toEqual(['fast', 'slow']);
    expect(await all.estimate('text-to-image', 'fast', { prompt: 'x' })).toEqual({
      amount: 2,
      unit: 'credits',
    });
    const quick = await all.run('text-to-image', { prompt: 'hi' }, { provider: 'fast' }).done;
    expect(atob(quick.outputs![0]!.base64!)).toBe('hi');
    const slow = all.run('text-to-image', { prompt: 'hi' }, { provider: 'slow' });
    const seen = new Set<string | undefined>();
    all.onChange(() => seen.add(slow.message));
    expect((await slow.done).outputs![0]!.uri).toBe('https://cdn/x.png');
    expect(slow.resume!.statusUrl).toContain('/api/jobs/');
    expect(seen).toContain('Drawing');
    let said = '';
    const r = await all.run(
      'llm',
      { system: '', messages: [], tools: [], run: () => {} },
      {
        onText: (d) => {
          said += d;
        },
      },
    ).done;
    expect([said, r.text, r.toolCalls![0]!.name]).toEqual(['Hello there', 'Hello there', 'look']);
    const stop = all.run('text-to-image', { prompt: 'hi' }, { provider: 'slow' });
    await vi.waitFor(() => expect(stop.resume).toBeTruthy());
    stop.cancel();
    await vi.waitFor(() => expect(cancelled).toBe(true));
  }, 15000);
  it('picks a job up again from its address', async () => {
    const url = await serve({
      patience: 5,
      providers: {
        'text-to-image': {
          id: 'slow',
          inputs: text,
          run: async () => {
            await wait(700);
            return { text: 'later' };
          },
        },
      },
    });
    const { job } = await (
      await fetch(`${url}/run`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'text-to-image', input: { prompt: 'x' } }),
      })
    ).json();
    const all = new Providers();
    all.register((await connectBackend(url, { headers })).providers);
    expect(
      (await all.run('text-to-image', { prompt: 'x' }, { resume: { statusUrl: job.statusUrl } }).done).text,
    ).toBe('later');
    expect((await fetch(`${url}/jobs/${job.id}`, { headers: { 'x-user': 'eve' } })).status).toBe(404);
  });
  it('carries local files, stores outputs, and keeps private errors private', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const url = await serve({
      storage: () => ({
        upload: async (f) => {
          const uri = `https://files/${files.size}`;
          files.set(uri, f);
          return { uri };
        },
      }),
      providers: {
        'image-edit': {
          id: 'e',
          run: async ({ image }) => ({
            outputs: [{ blob: new Blob([`edited ${await image.blob.text()}`], { type: 'image/png' }) }],
          }),
        },
        'text-to-image': {
          id: 'x',
          run: async () => {
            throw new Error('db password is hunter2');
          },
        },
      },
    });
    const { providers, storage } = await connectBackend(url, { headers });
    const all = new Providers();
    all.register(providers);
    const r = await all.run('image-edit', {
      image: { uri: 'blob:x', blob: new Blob(['cat'], { type: 'image/png' }) },
      prompt: 'x',
    }).done;
    expect(await files.get(r.outputs![0]!.uri!)!.text()).toBe('edited cat');
    expect(storage!.import).toBeUndefined();
    all.get('text-to-image').retries = 0;
    await expect(all.run('text-to-image', { prompt: 'x' }).done).rejects.toThrow(
      'Something went wrong on the server',
    );
    vi.restoreAllMocks();
  });
  it('carries files nested in lists', async () => {
    const url = await serve({
      providers: {
        'text-to-image': {
          id: 'n',
          inputs: {
            refs: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                fields: { file: { type: 'media', required: true }, weight: { type: 'number', default: 1 } },
              },
            },
          },
          run: async ({ refs }) => ({
            text: (
              await Promise.all(refs.map(async (r: any) => `${await r.file.blob.text()}*${r.weight}`))
            ).join(),
          }),
        },
      },
    });
    const all = new Providers();
    all.register((await connectBackend(url, { headers })).providers);
    const file = (t: string) => ({ uri: 'blob:x', blob: new Blob([t], { type: 'image/png' }) });
    expect(
      (await all.run('text-to-image', { refs: [{ file: file('a'), weight: 2 }, { file: file('b') }] }).done)
        .text,
    ).toBe('a*2,b*1');
  });
  it('sends Zod inputs to the page as plain fields and checks them on the server', async () => {
    const url = await serve({
      providers: {
        'text-to-image': defineProvider({
          id: 'z',
          inputs: z.object({ prompt: z.string().min(5).meta({ title: 'Prompt' }) }),
          run: ({ prompt }) => ({ text: prompt }),
        }),
      },
    });
    const all = new Providers();
    all.register((await connectBackend(url, { headers })).providers);
    expect(all.inputs('text-to-image')).toEqual({
      prompt: { type: 'string', title: 'Prompt', required: true },
    });
    expect((await all.run('text-to-image', { prompt: 'hello' }).done).text).toBe('hello');
    await expect(all.run('text-to-image', { prompt: 'hi' }).done).rejects.toThrow('Prompt: ');
  });
  it('refuses strangers and people out of credit', async () => {
    const url = await serve({
      allow: () => 'Out of credits',
      providers: { 'text-to-image': { id: 'x', inputs: text, run: () => ({}) } },
    });
    await expect(connectBackend(url)).rejects.toThrow('Sign in first');
    const all = new Providers();
    all.register((await connectBackend(url, { headers })).providers);
    await expect(all.run('text-to-image', { prompt: 'x' }).done).rejects.toThrow('Out of credits');
    expect(() => createHandler({} as never)).toThrow('authorize');
  });
  it('saves, lists and detects conflicts', async () => {
    const { projects: store } = await connectBackend(await serve({ projects }), { headers });
    const { id, version } = await store!.save({ name: 'One', scene: '{}' });
    expect(await store!.list!()).toEqual([{ id, name: 'One' }]);
    await store!.save({ id, name: 'One', scene: '{"a":1}', version });
    await expect(store!.save({ id, name: 'One', scene: '{}', version })).rejects.toMatchObject({
      code: 'conflict',
    });
    expect((await store!.load(id)).scene).toBe('{"a":1}');
    expect(store!.versions).toBeUndefined();
  });
  it('sends your headers only to your own origin', async () => {
    const seen: (string | undefined)[] = [];
    const other = createServer((q, r) => {
      seen.push(q.headers['x-user'] as string);
      r.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({ job: { status: 'done', result: { text: 'ok' } } }),
      );
    });
    await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
    const away = `http://127.0.0.1:${(other.address() as { port: number }).port}/status`;
    http = createServer((_, r) =>
      r
        .writeHead(202, { 'content-type': 'application/json' })
        .end(JSON.stringify({ job: { statusUrl: away } })),
    );
    await new Promise<void>((ok) => http!.listen(0, '127.0.0.1', ok));
    const r = await callEndpoint(
      { endpoint: `http://127.0.0.1:${(http.address() as { port: number }).port}/`, headers },
      { input: {} },
      { signal: new AbortController().signal, progress: () => {}, type: 't', provider: 'p' },
    );
    expect(r.text).toBe('ok');
    expect(seen).toEqual([undefined]);
    other.closeAllConnections();
    other.close();
  });
});

describe('generating onto the timeline', () => {
  it('fills a placeholder as part of one undo step', async () => {
    const { engine, providers, generator } = await setup();
    const B = engine.block;
    let go = (): void => {};
    providers.register('text-to-image', {
      id: 'a',
      run: () =>
        new Promise((ok) => {
          go = () =>
            ok({ outputs: [{ uri: 'https://x/a.png', ...png }], cost: { amount: 1, unit: 'credits' } });
        }),
    });
    const g = await generator.start('text-to-image', { prompt: 'sea' });
    const id = g.clip!;
    expect(generator.pending(id)?.type).toBe('text-to-image');
    expect(B.isFillEnabled(id)).toBe(false);
    const other = B.create('text', true);
    B.appendChild(engine.scene.getCurrentPage()!, other); // Work goes on meanwhile.
    await wait(5);
    go();
    await g.done;
    expect(B.getString(B.getFill(id)!, 'fill/image/imageFileURI')).toBe('https://x/a.png');
    expect([B.getWidth(id), B.getHeight(id)]).toEqual([1920, 1080]);
    expect(generator.provenance(id)).toMatchObject({
      provider: 'a',
      input: { prompt: 'sea' },
      cost: { amount: 1 },
    });
    expect(generator.pending(id)).toBeNull();
    engine.editor.undo();
    expect(B.isValid(other)).toBe(false);
    expect(B.getType(B.getFill(id)!)).toContain('image');
    engine.editor.undo();
    expect(B.isValid(id)).toBe(false);
    engine.editor.redo();
    expect(B.getString(B.getFill(id)!, 'fill/image/imageFileURI')).toBe('https://x/a.png');
  });
  it('replaces a video in place, keeps the trim either way, and puts the original back', async () => {
    const { engine, commands, providers, generator } = await setup();
    const B = engine.block;
    const clip = await commands.run<number>('clip.media', {
      uri: 'https://x/a.mp4',
      kind: 'video',
      length: 20,
      width: 1920,
      height: 1080,
      from: 5,
      duration: 4,
      start: 1,
    });
    let length = 4;
    let sent: any;
    providers.register('video-upscale', {
      id: 'u',
      run: (i) => {
        sent = i;
        return {
          outputs: [
            {
              uri: `https://x/up${length}.mp4`,
              mimeType: 'video/mp4',
              width: 3840,
              height: 2160,
              duration: length,
            },
          ],
        };
      },
    });
    await (
      await generator.start('video-upscale', { video: String(clip), scale: 2 })
    ).done;
    expect(sent.video).toMatchObject({ uri: 'https://x/a.mp4', start: 5, end: 9, duration: 20 });
    const f = () => B.getFill(clip)!;
    expect([B.getTrimOffset(f()), B.getDuration(clip), B.getTimeOffset(clip)]).toEqual([0, 4, 1]);
    generator.restore(clip);
    expect([B.getString(f(), 'fill/video/fileURI'), B.getTrimOffset(f()), B.getDuration(clip)]).toEqual([
      'https://x/a.mp4',
      5,
      4,
    ]);
    length = 20;
    await (
      await generator.start('video-upscale', { video: String(clip) })
    ).done;
    expect([B.getTrimOffset(f()), B.getDuration(clip)]).toEqual([5, 4]);
    await (
      await generator.again(clip)
    ).done;
    expect(sent.video.uri).toBe('https://x/a.mp4');
    expect(generator.provenance(clip)!.original!.uri).toBe('https://x/a.mp4');
  });
  it('adds dubbed sound beside a video and mutes the old one', async () => {
    const { engine, commands, providers, generator } = await setup();
    const B = engine.block;
    const clip = await commands.run<number>('clip.media', {
      uri: 'a.mp4',
      kind: 'video',
      length: 6,
      width: 16,
      height: 9,
      start: 2,
    });
    providers.register('dubbing', {
      id: 'd',
      run: () => ({ outputs: [{ uri: 'https://x/d.wav', mimeType: 'audio/wav', duration: 6 }] }),
    });
    const {
      clips: [sound],
    } = await (
      await generator.start('dubbing', { media: String(clip), language: 'Spanish' })
    ).done;
    expect(B.isMuted(B.getFill(clip)!)).toBe(true);
    expect([B.getTimeOffset(sound!), B.getDuration(sound!)]).toEqual([2, 6]);
  });
  it('turns words into captions, in timeline time', async () => {
    const { engine, commands, providers, generator } = await setup();
    const B = engine.block;
    const clip = await commands.run<number>('clip.media', {
      uri: 'a.mp3',
      kind: 'audio',
      length: 10,
      start: 3,
    });
    providers.register('speech-to-text', {
      id: 's',
      run: () => ({
        data: {
          words: [
            { text: 'Hello', start: 0, end: 0.4 },
            { text: 'there.', start: 0.4, end: 1 },
            { text: 'Again', start: 2, end: 2.5 },
          ],
        },
      }),
    });
    const { clips } = await (await generator.start('speech-to-text', { audio: String(clip) })).done;
    expect(clips.map((c) => [B.getString(c, 'text/text'), B.getTimeOffset(c)])).toEqual([
      ['Hello there.', 3],
      ['Again', 5],
    ]);
  });
  it('masks with a matte', async () => {
    const { engine, commands, providers, generator } = await setup();
    const B = engine.block;
    const clip = await commands.run<number>('clip.media', {
      uri: 'a.png',
      kind: 'image',
      width: 640,
      height: 360,
    });
    providers.register('matting', {
      id: 'm',
      run: () => ({ outputs: [{ uri: 'https://x/m.png', ...png }] }),
    });
    const {
      clips: [mask],
    } = await (
      await generator.start('matting', { media: String(clip) })
    ).done;
    expect(B.getMatte(clip)).toEqual({ source: mask, mode: 'Luma' });
  });
  it('leaves a failed one to try again and removes a cancelled one', async () => {
    const { engine, providers, generator } = await setup();
    const B = engine.block;
    let fail = true;
    providers.register('text-to-image', {
      id: 'a',
      run: async () => {
        if (fail) {
          throw new ProviderError('No luck');
        }
        return { outputs: [{ uri: 'https://x/b.png', ...png }] };
      },
    });
    const g = await generator.start('text-to-image', { prompt: 'sea' });
    await expect(g.done).rejects.toThrow('No luck');
    expect(generator.pending(g.clip!)).toBeTruthy();
    fail = false;
    await (
      await generator.again(g.clip!, { prompt: 'sky' })
    ).done;
    expect(generator.provenance(g.clip!)!.input.prompt).toBe('sky');
    providers.register('text-to-image', { id: 'a', run: () => new Promise(() => {}) });
    const h = await generator.start('text-to-image', { prompt: 'x' });
    await wait(2);
    h.job.cancel();
    await h.done.catch(() => {});
    expect(B.isValid(h.clip!)).toBe(false);
  });
  it('resumes a long job after a reload', async () => {
    const a = await setup();
    a.providers.register('text-to-video', {
      id: 'v',
      run: (_, { remember }) => {
        remember!({ statusUrl: 'https://x/job/1' });
        return new Promise(() => {});
      },
    });
    const g = await a.generator.start('text-to-video', { prompt: 'x', duration: 3 });
    await wait(5);
    const scene = await a.engine.scene.saveToString();
    const b = await setup();
    await b.engine.scene.loadFromString(scene);
    let given: unknown;
    b.providers.register('text-to-video', {
      id: 'v',
      run: (_, { resume }) => {
        given = resume;
        return {
          outputs: [{ uri: 'https://x/v.mp4', mimeType: 'video/mp4', width: 1280, height: 720, duration: 3 }],
        };
      },
    });
    b.generator.resume();
    await wait(10);
    expect(given).toEqual({ statusUrl: 'https://x/job/1' });
    expect(b.generator.provenance(g.clip!)).toBeTruthy();
  });
});

describe('commands and the assistant', () => {
  it('runs by name, checks inputs and makes one undo step', async () => {
    const { engine, commands } = await setup();
    const B = engine.block;
    const id = await commands.run<number>('clip.text', { text: 'Hi', start: 1, duration: 2 });
    await commands.run('clip.keyframes', {
      clip: id,
      property: 'opacity',
      keyframes: [
        { time: 0, value: 0 },
        { time: 1, value: 1, easing: 'EaseOut' },
      ],
    });
    await commands.run('clip.animate', { clip: id, slot: 'in', animation: 'fade', duration: 0.4 });
    await commands.run('clip.effect', { clip: id, effect: 'glow' });
    expect(B.getTimedKeyframes(id, 'opacity')).toHaveLength(2);
    expect(B.getDuration(B.getInAnimation(id)!)).toBe(0.4);
    engine.editor.undo();
    expect(B.getEffects(id)).toHaveLength(0);
    for (const [c, p, m] of [
      ['nope', {}, 'no command'],
      ['clip.text', {}, 'needs text'],
      ['clip.text', { text: 1 }, 'must be a string'],
      ['clip.text', { text: 'x', colour: 1 }, 'It takes'],
      ['clip.move', { clip: 999, start: 0 }, 'no clip 999'],
      ['clip.set', { clip: id, property: 'opacty', value: 1 }, 'no property'],
      ['clip.animate', { clip: id, slot: 'loop', animation: 'fade' }, 'Use one of'],
    ] as const) {
      await expect(commands.run(c, p)).rejects.toThrow(m);
    }
    commands.allow = (c) => c !== 'clip.text';
    await expect(commands.run('clip.text', { text: 'x' })).rejects.toThrow('access');
    expect(commands.list().some((c) => c.id === 'clip.text')).toBe(false);
  });
  it('trims, splits, moves and links clips', async () => {
    const { engine, commands } = await setup();
    const B = engine.block;
    const a = await commands.run<number>('clip.shape', { shape: 'rect', start: 0, duration: 6 });
    const b = await commands.run<number>('clip.split', { clip: a, at: 2 });
    expect([B.getDuration(a), B.getDuration(b), B.getTimeOffset(b)]).toEqual([2, 4, 2]);
    await commands.run('clip.transition', { clip: a, transition: 'push', duration: 0.5 });
    expect(B.getTransition(a)).not.toBeNull();
    await commands.run('clip.move', { clip: b, start: 10 });
    expect(B.getTimeOffset(b)).toBe(10);
    expect(await commands.run('clip.trim', { clip: b, start: 11, end: 12 })).toMatchObject({
      start: 11,
      end: 12,
    });
    await commands.run('frame.resize', { width: 1080, height: 1920 });
    expect(B.getHeight(engine.scene.getCurrentPage()!)).toBe(1920);
  });
  it('lets a model work in steps, use models, and undo as one', async () => {
    const { engine, tools, providers, generator } = await setup();
    const B = engine.block;
    providers.register({
      'text-to-image': [
        { id: 'a', label: 'A', run: () => ({ outputs: [{ uri: 'https://x/a.png', ...png }] }) },
        { id: 'b', run: () => ({}) },
      ],
      llm: scriptedModel([
        {
          text: 'On it. ',
          toolCalls: [
            {
              name: 'run_commands',
              input: {
                note: 'Add a title',
                steps: [
                  { command: 'clip.text', params: { text: 'Hello' }, as: 't' },
                  { command: 'clip.set', params: { clip: '$t', property: 'opacity', value: 0.5 } },
                ],
              },
            },
            { name: 'edit', input: { note: 'x', calls: [{ method: 'block.destroyEverything', args: [] }] } },
          ],
        },
        (r) => {
          expect(r.messages.at(-1).results[1].isError).toBe(true);
          return { toolCalls: [{ name: 'generate_text_to_image', input: { prompt: 'sea', provider: 'a' } }] };
        },
        { text: 'Done.' },
      ]),
    });
    const image = tools.tools.find((t) => t.name === 'generate_text_to_image')!;
    expect((image.parameters.properties as any).provider.enum).toEqual(['a', 'b']);
    const agent = new Agent(engine.store, tools, providers);
    const before = B.findAll().length;
    await agent.run('Make a title');
    expect(agent.log.value.map((e) => e.role)).toEqual([
      'user',
      'assistant',
      'step',
      'step',
      'step',
      'assistant',
    ]);
    expect(B.findByType('text').map((t) => B.getOpacity(t))).toEqual([0.5]);
    expect(generator.active.size).toBe(0);
    engine.editor.undo();
    expect(B.findAll().length).toBe(before);
    expect(engine.editor.canUndo()).toBe(false);
  });
});

describe('working together', () => {
  it('merges edits from two people and keeps undo personal', async () => {
    const a = await setup();
    const B = a.engine.block;
    const t = await a.commands.run<number>('clip.text', { text: 'Hi' });
    const scene = await a.engine.scene.saveToString();
    const b = await setup();
    await b.engine.scene.loadFromString(scene);
    const queue: [Sync, SyncMessage][] = [];
    const sa: Sync = new Sync(a.engine.store, 'a', (m) => queue.push([sb, structuredClone(m)]));
    const sb: Sync = new Sync(b.engine.store, 'b', (m) => queue.push([sa, structuredClone(m)]));
    const flush = (): void => {
      while (queue.length) {
        const [s, m] = queue.shift()!;
        s.receive(m);
      }
    };
    const same = async (): Promise<void> => {
      const [x, y] = await Promise.all(
        [a, b].map(async (z) => {
          const d = JSON.parse(await z.engine.scene.saveToString());
          return { ...d, blocks: d.blocks.sort((p: any, q: any) => p.id - q.id) };
        }),
      );
      expect(x).toEqual(y);
    };
    // Different fields at the same moment: both stay.
    B.setOpacity(t, 0.3);
    a.engine.editor.addUndoStep();
    b.engine.block.replaceText(t, 'Bye');
    b.engine.editor.addUndoStep();
    flush();
    expect([B.getOpacity(t), B.getString(t, 'text/text')]).toEqual([0.3, 'Bye']);
    await same();
    // Same field: one winner on both screens.
    B.setRotation(t, 1);
    a.engine.editor.addUndoStep();
    b.engine.block.setRotation(t, 2);
    b.engine.editor.addUndoStep();
    flush();
    await same();
    // New clips at once.
    const n1 = await a.commands.run<number>('clip.text', { text: 'A' });
    const n2 = await b.commands.run<number>('clip.text', { text: 'B' });
    flush();
    expect(n1).not.toBe(n2);
    expect(B.isValid(n2)).toBe(true);
    await same();
    // Undo takes back my clip, not theirs.
    a.engine.editor.undo();
    flush();
    expect([B.isValid(n1), B.isValid(n2), b.engine.block.isValid(n1)]).toEqual([false, true, false]);
    await same();
    // Deleting a track while someone adds to it leaves nothing dangling.
    const row = B.getParent(n2)!;
    a.engine.block.destroy(row);
    a.engine.editor.addUndoStep();
    b.engine.block.appendChild(row, b.engine.block.create('text', true));
    b.engine.editor.addUndoStep();
    flush();
    await same();
    // A late joiner catches up on work nobody has saved.
    const c = await setup();
    await c.engine.scene.loadFromString(scene);
    const sc: Sync = new Sync(c.engine.store, 'c', (m) => {
      if ('hello' in m) {
        sa.receive(m);
      }
    });
    queue.length = 0;
    sc.hello();
    for (const [, m] of queue) {
      sc.receive(m);
    }
    expect(c.engine.block.getString(t, 'text/text')).toBe('Bye');
    expect(c.engine.block.getOpacity(t)).toBe(0.3);
  });
});

describe('projects', () => {
  const files = new Map<string, { scene: string; name: string; version: number }>();
  const store: ProjectStore = {
    load: async (id) => {
      const f = files.get(id)!;
      return { id, name: f.name, scene: f.scene, version: String(f.version) };
    },
    save: async ({ id = 'n1', name, scene, version }) => {
      const old = files.get(id);
      if (old && String(old.version) !== version) {
        throw Object.assign(new Error('Changed elsewhere'), { code: 'conflict' });
      }
      files.set(id, { name, scene, version: (old?.version ?? 0) + 1 });
      return { id, version: String((old?.version ?? 0) + 1) };
    },
  };
  beforeEach(() => files.clear());
  it('saves by itself after the first save, and handles a conflict both ways', async () => {
    const { engine, commands } = await setup();
    const p = new Project(sceneDocument(engine), store, null, { autosave: 0.01 });
    p.settle();
    await commands.run('clip.text', { text: 'One' });
    expect(p.unsaved).toBe(true);
    await wait(30);
    expect(files.size).toBe(0);
    await p.save();
    expect(p.state).toMatchObject({ id: 'n1', status: 'saved' });
    await commands.run('clip.text', { text: 'Two' });
    await vi.waitFor(() => expect(files.get('n1')!.scene).toContain('Two'));
    expect(p.state.status).toBe('saved');
    files.get('n1')!.version++;
    let asked = 0;
    p.events.conflict = () => {
      asked++;
    };
    await commands.run('clip.text', { text: 'Three' });
    await vi.waitFor(() => expect(p.state.status).toBe('conflict'));
    expect(asked).toBe(1);
    await p.resolve('mine');
    expect(files.get('n1')!.scene).toContain('Three');
    expect(p.state.status).toBe('saved');
    files.get('n1')!.version++;
    await commands.run('clip.text', { text: 'Four' });
    await vi.waitFor(() => expect(p.state.status).toBe('conflict'));
    await p.resolve('theirs');
    expect(await engine.scene.saveToString()).not.toContain('Four');
    p.dispose();
  });
  it('restores an earlier version as an edit', async () => {
    const { engine, commands } = await setup();
    const p = new Project(
      sceneDocument(engine),
      { ...store, loadVersion: async () => ({ scene: first }) },
      null,
      { autosave: false },
    );
    const first = await engine.scene.saveToString();
    await commands.run('clip.text', { text: 'One' });
    await p.save();
    await p.restore('v1');
    expect(engine.block.findByType('text')).toHaveLength(0);
    engine.editor.undo();
    expect(engine.block.findByType('text')).toHaveLength(1);
    p.dispose();
  });
});

describe('the provider check', () => {
  it('passes a good provider and names what is wrong with a bad one', async () => {
    const good = await checkProvider('text-to-image', {
      id: 'g',
      run: () => ({ outputs: [{ uri: 'x', mimeType: 'image/png' }] }),
    });
    expect(good.checks.filter((c) => !c.ok)).toEqual([]);
    const bad = await checkProvider('text-to-image', {
      id: 'g',
      run: () => ({ outputs: [{ uri: 'x', base64: 'y', mimeType: 'video/mp4' }] }),
    });
    expect(bad.ok).toBe(false);
    expect(bad.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual([
      'Each file comes one way',
      'The file is the right kind',
    ]);
    expect((await checkProvider('llm', scriptedModel([{ text: 'hi' }]))).ok).toBe(true);
  });
});
