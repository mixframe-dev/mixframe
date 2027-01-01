/** Stand-ins for models, and a check that a provider keeps to the format. Neither calls a real service. */
import { ProviderError } from '../core/http';
import { choices, type Input, type InputField, type MediaRef } from '../core/schema/fields';
import type { InputSchema } from '../core/schema/fields';
import {
  connect,
  type Output,
  type Provider,
  type ProviderMap,
  Providers,
  type RunContext,
} from '../ai/providers';
import { modelType, modelTypes } from '../ai/model-types';

// --- checking ---
export interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}
export interface CheckOptions {
  /** What to send. Filled from the defaults, with sample media, when left out. */
  input?: Input;
  /** Seconds to wait. Default 120. */
  timeout?: number;
  /** Also start a second run and cancel it. This may cost as much as a full run. Default false. */
  cancel?: boolean;
}
/** Runs a provider once for real and reports what is off. */
export async function checkProvider(
  type: string,
  provider: Provider,
  o: CheckOptions = {},
): Promise<{ ok: boolean; checks: Check[] }> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail?: string): boolean => {
    checks.push({ name, ok, ...(ok || !detail ? {} : { detail }) });
    return ok;
  };
  const t = modelType(type);
  const schema = connect(provider).inputs ?? t.inputs;
  const end = (): { ok: boolean; checks: Check[] } => ({ ok: checks.every((c) => c.ok), checks });
  add(
    'It is a known type',
    modelTypes().some((x) => x.id === type),
    `"${type}" is not built in; define it with defineModelType if that is intended`,
  );
  add('It has an id', /^[\w.:/-]+$/.test(provider.id ?? ''), 'Use letters, digits and . : / - _');
  if (type === 'realtime') {
    add('It can connect', typeof provider.connect === 'function', 'realtime providers need connect()');
    return end();
  }
  if (
    !add('It has one way to run', !!provider.run !== !!provider.endpoint, 'Give run or endpoint, not both')
  ) {
    return end();
  }
  const kinds = [
    'string',
    'number',
    'integer',
    'boolean',
    'media',
    'mask',
    'object',
    'array',
    'record',
    'union',
    'json',
  ];
  const faulty = (f: InputField | undefined): boolean =>
    !f ||
    !kinds.includes(f.type) ||
    !!(f.enum && f.default !== undefined && !choices(f).some((c) => c.value === f.default)) ||
    (f.type === 'object' && (!f.fields || Object.values(f.fields).some(faulty))) ||
    ((f.type === 'array' || f.type === 'record') && faulty(f.items)) ||
    (f.type === 'union' && (!f.options?.length || f.options.some((o) => faulty(o.field))));
  const bad = Object.entries(schema).filter(([, f]) => faulty(f));
  add('Its inputs are described properly', !bad.length, `Look at: ${bad.map(([k]) => k).join(', ')}`);
  const input =
    o.input ??
    (type === 'llm'
      ? {
          system: 'Answer in one word.',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Say hello.' }] }],
          tools: [],
        }
      : await sampleInput(schema));
  const all = new Providers();
  const seen: number[] = [];
  all.register(type, { ...provider, retries: 0, timeout: o.timeout ?? 120 });
  if (provider.estimate) {
    let c: unknown;
    try {
      c = await provider.estimate(input);
    } catch (e) {
      c = e;
    }
    add(
      'Its estimate is a cost or null',
      c === null || (typeof (c as any)?.amount === 'number' && typeof (c as any)?.unit === 'string'),
      'Return { amount, unit } or null',
    );
  }
  try {
    const job = all.run(type, input);
    const off = all.onChange(() => {
      if (job.progress !== undefined) {
        seen.push(job.progress);
      }
    });
    const r = await job.done;
    off();
    add('It finishes', true);
    add(
      'Progress runs from 0 to 1',
      seen.every((v, i) => v >= 0 && v <= 1 && (i === 0 || v >= seen[i - 1]!)),
      'Progress went backwards',
    );
    if (['image', 'video', 'audio', 'mask'].includes(t.output)) {
      if (add('It returns a file', !!r.outputs?.length, 'outputs is empty')) {
        const file = r.outputs![0]!;
        const ways = [file.uri, file.blob, file.base64].filter((x) => x !== undefined).length;
        const mime = file.mimeType ?? file.blob?.type;
        add('Each file comes one way', ways === 1, 'Give one of uri, blob or base64');
        if (mime) {
          add(
            'The file is the right kind',
            t.output === 'mask' ? /^(image|video)\//.test(mime) : mime.startsWith(`${t.output}/`),
            `Expected ${t.output}, got ${mime}`,
          );
        } else {
          add('It says what the file is', false, 'Set mimeType on the output');
        }
      }
    } else if (t.output === 'captions') {
      const list = r.data?.segments ?? r.data?.words;
      add(
        'It returns timed text',
        Array.isArray(list) &&
          list.every(
            (w: any) => typeof w.text === 'string' && typeof w.start === 'number' && w.end >= w.start,
          ),
        'data.words or data.segments should be [{ text, start, end }]',
      );
    } else if (t.output === 'text') {
      add('It returns text or tool calls', typeof r.text === 'string' || !!r.toolCalls?.length);
    } else {
      add('It returns data', r.data !== undefined || r.text !== undefined || !!r.outputs?.length);
    }
    if (r.cost) {
      add(
        'Its cost is a number and a unit',
        typeof r.cost.amount === 'number' && typeof r.cost.unit === 'string',
      );
    }
  } catch (e) {
    add('It finishes', false, (e as Error).message);
    return end();
  }
  if (o.cancel) {
    let told = false;
    const watched: Provider = {
      ...provider,
      retries: 0,
      ...(provider.run
        ? {
            run: (i, c) => {
              c.signal.addEventListener('abort', () => {
                told = true;
              });
              return provider.run!(i, c);
            },
          }
        : {}),
    };
    all.register(type, watched);
    const job = all.run(type, input);
    setTimeout(() => job.cancel(), 30);
    await job.done.catch(() => {});
    add(
      'It can be cancelled',
      job.status === 'cancelled' || (job.status === 'done' && !told),
      `It ended as ${job.status}`,
    );
  }
  return end();
}
export async function sampleInput(schema: InputSchema): Promise<Input> {
  const out: Input = {};
  for (const [k, f] of Object.entries(schema)) {
    if (f.required || f.default !== undefined) {
      out[k] = await sampleOf(f);
    }
  }
  return out;
}
async function sampleOf(f: InputField): Promise<unknown> {
  if (f.default !== undefined) {
    return structuredClone(f.default);
  }
  if (f.const !== undefined) {
    return f.const;
  }
  if (f.enum) {
    return choices(f)[0]!.value;
  }
  switch (f.type) {
    case 'media':
    case 'mask':
      return sampleMedia([f.accept ?? 'image'].flat()[0]!);
    case 'object':
      return sampleInput(f.fields ?? {});
    case 'array':
      return Promise.all(Array.from({ length: Math.max(1, f.minItems ?? 0) }, () => sampleOf(f.items!)));
    case 'record':
      return { sample: await sampleOf(f.items!) };
    case 'union':
      return sampleOf(f.options![0]!.field);
    case 'string':
      return 'A quiet harbor at dawn';
    case 'boolean':
      return true;
    case 'json':
      return {};
    default:
      return f.minimum ?? 1;
  }
}
async function sampleMedia(kind: string): Promise<MediaRef> {
  const file =
    kind === 'audio'
      ? tone(1, 220)
      : kind === 'video'
        ? await film(1, 320, 180, 'Sample', 200)
        : await picture(320, 180, 'Sample', 200);
  return {
    uri: URL.createObjectURL(file),
    blob: file,
    mimeType: file.type,
    name: `sample.${file.type.split('/')[1]}`,
    ...(kind === 'audio'
      ? { duration: 1 }
      : { width: 320, height: 180, ...(kind === 'video' ? { duration: 1 } : {}) }),
  };
}

// --- stand-ins ---
const LABEL = 'Placeholder, not a model';
type G = OffscreenCanvasRenderingContext2D;
function draw(g: G, w: number, h: number, text: string, hue: number, time: number): void {
  const sky = g.createLinearGradient(0, 0, w * 0.4, h);
  sky.addColorStop(0, `hsl(${hue} 46% 26%)`);
  sky.addColorStop(1, `hsl(${(hue + 46) % 360} 62% 58%)`);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 4; i++) {
    g.fillStyle = `hsl(${(hue + 18 * i) % 360} 40% ${32 - i * 6}% / .85)`;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += w / 40) {
      g.lineTo(
        x,
        h * (0.56 + i * 0.11) +
          Math.sin((x / w) * (4 + i * 1.7) + i * 2 + time * (0.5 + i * 0.35)) * h * 0.055,
      );
    }
    g.lineTo(w, h);
    g.fill();
  }
  const size = Math.max(12, h * 0.045);
  g.fillStyle = '#000a';
  g.fillRect(0, h - size * 3.6, w, size * 3.6);
  g.fillStyle = '#fff';
  g.font = `600 ${size}px sans-serif`;
  g.fillText(text.slice(0, Math.floor((w / size) * 1.75)), size, h - size * 2);
  g.fillStyle = '#ffffffa8';
  g.font = `${size * 0.72}px sans-serif`;
  g.fillText(LABEL, size, h - size * 0.9);
}
const hueOf = (s: string): number => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
async function picture(
  w: number,
  h: number,
  text: string,
  hue: number,
  under?: ImageBitmap | null,
  filter = 'none',
): Promise<Blob> {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  if (under) {
    g.filter = filter;
    g.drawImage(under, 0, 0, w, h);
    g.filter = 'none';
    const s = Math.max(11, h * 0.035);
    g.fillStyle = '#000a';
    g.fillRect(0, h - s * 2, w, s * 2);
    g.fillStyle = '#fff';
    g.font = `${s}px sans-serif`;
    g.fillText(`${text}. ${LABEL}`, s, h - s * 0.65);
  } else {
    draw(g, w, h, text, hue, 0);
  }
  return c.convertToBlob({ type: 'image/png' });
}
async function film(
  seconds: number,
  w: number,
  h: number,
  text: string,
  hue: number,
  ctx?: RunContext,
  under?: ImageBitmap | null,
): Promise<Blob> {
  const {
    BufferTarget,
    CanvasSource,
    Mp4OutputFormat,
    Output: File_,
    WebMOutputFormat,
    canEncodeVideo,
  } = await import('mediabunny');
  const mp4 = await canEncodeVideo('avc', { width: w, height: h, bitrate: 2e6 });
  const target = new BufferTarget();
  const output = new File_({ format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target });
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d')!;
  const source = new CanvasSource(c, { codec: mp4 ? 'avc' : 'vp9', bitrate: 2e6 });
  const fps = 24;
  const n = Math.max(1, Math.round(seconds * fps));
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  for (let i = 0; i < n; i++) {
    if (ctx?.signal.aborted) {
      await output.cancel();
      throw ctx.signal.reason;
    }
    draw(g, w, h, text, hue, i / fps);
    if (under) {
      const k = 1.02 + (i / n) * 0.12;
      const hh = h - Math.max(12, h * 0.045) * 3.6;
      g.save();
      g.beginPath();
      g.rect(0, 0, w, hh);
      g.clip();
      g.drawImage(under, (w - w * k) / 2, (h - h * k) / 2, w * k, h * k);
      g.restore();
    }
    await source.add(i / fps, 1 / fps);
    if (i % 12 === 0) {
      ctx?.progress(0.1 + (i / n) * 0.85, 'Drawing frames');
    }
  }
  await output.finalize();
  return new Blob([target.buffer!], { type: mp4 ? 'video/mp4' : 'video/webm' });
}
function tone(seconds: number, base: number, notes = [1, 1.25, 1.5, 1.875]): Blob {
  const rate = 24000;
  const n = Math.round(seconds * rate);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const s = (at: number, t: string): void => {
    for (let i = 0; i < t.length; i++) {
      v.setUint8(at + i, t.charCodeAt(i));
    }
  };
  s(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  s(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  s(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const beat = Math.floor(t * 2);
    const f = base * notes[(beat * 3) % notes.length]!;
    const e = Math.exp(-((t * 2) % 1) * 3) * Math.min(1, (seconds - t) * 8);
    v.setInt16(
      44 + i * 2,
      (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(4 * Math.PI * f * t) * 0.18) * e * 14000,
      true,
    );
  }
  return new Blob([v.buffer], { type: 'audio/wav' });
}
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((ok, no) => {
    const t = setTimeout(ok, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        no(signal.reason);
      },
      { once: true },
    );
  });
const bitmap = async (m: unknown): Promise<ImageBitmap | null> => {
  const r = m as MediaRef | undefined;
  if (!r?.uri || r.mimeType?.startsWith('video')) {
    return null;
  }
  try {
    return await createImageBitmap(r.blob ?? (await (await fetch(r.uri)).blob()));
  } catch {
    return null;
  }
};
const shape = (ratio: unknown): [number, number] =>
  (({ '9:16': [720, 1280], '1:1': [960, 960], '4:5': [864, 1080] }) as Record<string, [number, number]>)[
    String(ratio)
  ] ?? [1280, 720];

/** One stand-in for most types. They run in the browser, cost nothing and say on the picture what they are. */
export function mockProviders(
  o: { /** Milliseconds each run pretends to think. Default 900. */ delay?: number } = {},
): ProviderMap {
  const delay = o.delay ?? 900;
  const mock = (
    run: (input: any, c: RunContext) => Promise<{ outputs?: Output[]; data?: unknown; text?: string }>,
  ): Provider => ({
    id: 'placeholder',
    label: 'Placeholder',
    description: 'Shows how this works. No model is called and nothing leaves this page.',
    estimate: () => ({ amount: 0, unit: 'USD' }),
    run: async (input, c) => {
      for (let i = 0; i < 4; i++) {
        c.progress(i * 0.03, 'Thinking');
        await pause(delay / 4, c.signal);
      }
      return { ...(await run(input, c)), model: 'placeholder', cost: { amount: 0, unit: 'USD' } };
    },
  });
  const one = (blob: Blob, more: Partial<Output> = {}): { outputs: Output[] } => ({
    outputs: [{ blob, mimeType: blob.type, ...more }],
  });
  const still = (label: string, filter: string) =>
    mock(async (i) => {
      const b = await bitmap(i.image);
      return one(
        await picture(
          b?.width ?? 1280,
          b?.height ?? 720,
          i.prompt ?? label,
          hueOf(i.prompt ?? label),
          b,
          filter,
        ),
      );
    });
  const used = (m: MediaRef | undefined, fallback = 4): number =>
    Math.min(20, m?.end !== undefined ? m.end - (m.start ?? 0) : (m?.duration ?? fallback));
  const clip = (label: string, longer = 0) =>
    mock(async (i, c) => {
      const m = (i.video ?? i.media) as MediaRef | undefined;
      return one(
        await film(
          used(m) + (longer ? (i.duration ?? longer) : 0),
          1280,
          720,
          i.prompt ?? label,
          hueOf(i.prompt ?? label),
          c,
        ),
      );
    });
  return {
    'text-to-image': mock(async (i) => one(await picture(...shape(i.ratio), i.prompt, hueOf(i.prompt)))),
    'image-edit': still('Edited', 'saturate(1.6) hue-rotate(25deg)'),
    'image-inpaint': still('Part replaced', 'contrast(1.15)'),
    'image-upscale': still('Upscaled', 'none'),
    'background-removal': still('Background removed', 'grayscale(1)'),
    'image-outpaint': mock(async (i) =>
      one(await picture(...shape(i.ratio), i.prompt ?? 'Extended', hueOf(i.prompt ?? 'Extended'))),
    ),
    'text-to-video': mock(async (i, c) =>
      one(await film(i.duration, ...shape(i.ratio), i.prompt, hueOf(i.prompt), c)),
    ),
    'image-to-video': mock(async (i, c) =>
      one(await film(i.duration, 1280, 720, i.prompt ?? 'Animated image', 210, c, await bitmap(i.image))),
    ),
    'video-edit': clip('Edited video'),
    'video-inpaint': clip('Filled in'),
    'video-upscale': clip('Upscaled video'),
    'video-extend': clip('Extended video', 4),
    // It hums instead of speaking, one note to a word, so timing and placing can be tried.
    'text-to-speech': {
      ...mock(async (i) => one(tone(Math.max(1, i.text.length / 14), 180, [1, 1.12, 0.94, 1.05]))),
      description: 'Hums instead of speaking. Connect a speech model to hear the words.',
      clones: true,
      voices: [],
    },
    'speech-edit': {
      ...mock(async (i) =>
        one(
          tone(
            used(i.audio) * Math.max(0.5, Math.min(2, i.text.length / i.original.length)),
            180,
            [1, 1.12, 0.94, 1.05],
          ),
        ),
      ),
      description: 'Hums instead of speaking. Connect a speech model to hear the words.',
    },
    'music-edit': mock(async (i) => one(tone(used(i.audio), 130 + (hueOf(i.prompt) % 90)))),
    'speech-to-speech': mock(async (i) => one(tone(used(i.audio), 150, [1, 1.1, 0.9]))),
    'text-to-music': mock(async (i) => one(tone(i.duration, 130 + (hueOf(i.prompt) % 90)))),
    'text-to-sound': mock(async (i) => one(tone(i.duration, 70, [1, 0.8]))),
    'speech-to-text': mock(async (i) => {
      const n = used(i.audio);
      const words =
        'These are placeholder captions. Connect a speech model to hear what was really said.'.split(' ');
      const step = Math.min(0.42, n / words.length);
      return { data: { words: words.map((text, k) => ({ text, start: k * step, end: (k + 0.92) * step })) } };
    }),
    'image-analysis': mock(async () => ({
      text: 'A placeholder description. Connect a model to describe the picture.',
    })),
  };
}
/** A language model that answers from a script, for tests of the assistant. */
export function scriptedModel(
  turns: (
    | { text?: string; toolCalls?: { name: string; input: Record<string, unknown> }[] }
    | ((request: any) => { text?: string; toolCalls?: { name: string; input: Record<string, unknown> }[] })
  )[],
): Provider {
  let n = 0;
  return {
    id: 'scripted',
    label: 'Scripted',
    run: async (request, { text }) => {
      const next = turns[n++];
      if (!next) {
        throw new ProviderError('The script ran out');
      }
      const r = typeof next === 'function' ? next(request) : next;
      for (const w of (r.text ?? '').split(/(?<= )/)) {
        text?.(w);
      }
      return {
        text: r.text ?? '',
        toolCalls: (r.toolCalls ?? []).map((c, i) => ({ id: `call-${n}-${i}`, ...c })),
      };
    },
  };
}

/** What the document knows, for tests that go through all of it. */
export { LIBRARY } from '../scene/effects/library';
export { TYPES } from '../scene/document/schema';
