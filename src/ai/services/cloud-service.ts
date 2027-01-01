/** What the cloud services have in common. */
import { soundPart } from '../../media/audio/samples';
import type { Known, Takes } from '../registry/model-inputs';
import { ProviderError } from '../../core/http';
import type { MediaRef } from '../../core/schema/fields';
import { base64, fileOf } from './openai';
import type { Provider, ProviderMap, Result, RunContext, Word } from '../providers';
import { modelType } from '../model-types';

export type CloudId = 'openai' | 'anthropic' | 'gemini' | 'huggingface' | 'openrouter' | 'litellm';
/** What a model is wanted for. */
export type Purpose =
  'chat' | 'transcription' | 'speech' | 'image' | 'imageEdit' | 'video' | 'videoFromImage' | 'music';
export const PURPOSES: { id: Purpose; label: string; about: string; type: string }[] = [
  { id: 'chat', label: 'Assistant', about: 'Edits when asked in plain words', type: 'llm' },
  { id: 'transcription', label: 'Captions', about: 'Writes down what is said', type: 'speech-to-text' },
  { id: 'speech', label: 'Speech', about: 'Reads text out loud', type: 'text-to-speech' },
  { id: 'image', label: 'Images', about: 'From a description', type: 'text-to-image' },
  { id: 'imageEdit', label: 'Changing images', about: 'From an image and a description', type: 'image-edit' },
  { id: 'video', label: 'Video', about: 'From a description', type: 'text-to-video' },
  {
    id: 'videoFromImage',
    label: 'Animating images',
    about: 'Video that starts from an image',
    type: 'image-to-video',
  },
  { id: 'music', label: 'Music', about: 'From a description', type: 'text-to-music' },
];
export interface CloudModel extends Known {
  id: string;
  label: string;
  /** What sets it apart, in a few words. */
  note?: string;
  /** The registry puts it first. */
  recommended?: boolean;
  /** Speech: what it can sound like. */
  voices?: string[];
}
export interface Connection {
  service: CloudId;
  apiKey?: string;
  /** LiteLLM: where it runs. The others: only to go through a proxy of yours. */
  baseURL?: string;
  headers?: Record<string, string>;
  /** One model, or several to choose from, for each purpose. Without any, the registry's. */
  models?: Partial<Record<Purpose, (string | CloudModel)[]>>;
  /** What this service comes before the others for. */
  first?: Purpose[];
}
export interface Cloud {
  id: CloudId;
  label: string;
  about: string;
  /** Where people get a key. */
  keys?: string;
  /** It runs at an address of its own. */
  address?: string;
  keyLike: string;
  /** What it can do. Default: everything. */
  purposes?: Purpose[];
  /** Which of these it can run today, for services whose list doesn't say. */
  serves?(c: Connection, models: CloudModel[], purpose: Purpose, signal?: AbortSignal): Promise<CloudModel[]>;
  /** Refuses a key that doesn't work. */
  check(c: Connection, signal?: AbortSignal): Promise<void>;
  /** The models there are, the most used first where the service says so. */
  list(c: Connection, purpose: Purpose, signal?: AbortSignal): Promise<CloudModel[]>;
  /** Services where people may name a model that isn't listed: its id, from what they typed or pasted. */
  named?(text: string): string | null;
  /** Look further than `list` goes, for services with more models than fit in one. */
  search?(c: Connection, purpose: Purpose, text: string, signal?: AbortSignal): Promise<CloudModel[]>;
  /** Who could run a model, for services that pass it on. Each may take other things. */
  hosts?(c: Connection, m: CloudModel, purpose: Purpose, signal?: AbortSignal): Promise<string[]>;
  /** What a model takes, where models say so themselves. */
  describe?(c: Connection, m: CloudModel, purpose: Purpose, signal?: AbortSignal): Promise<Takes | undefined>;
  connect(c: Connection): ProviderMap;
}
export const modelOf = (m: string | CloudModel): CloudModel =>
  typeof m === 'string' ? { id: m, label: m } : m;
export const chosen = (c: Connection, p: Purpose): CloudModel[] => (c.models?.[p] ?? []).map(modelOf);
export const without = (type: string, ...keys: string[]): Provider['inputs'] =>
  Object.fromEntries(Object.entries(modelType(type).inputs).filter(([k]) => !keys.includes(k)));
export const get = async (url: string, c: Connection, signal?: AbortSignal): Promise<any> => {
  let r: Response;
  try {
    r = await fetch(url, {
      headers: { ...(c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {}), ...c.headers },
      ...(signal ? { signal } : {}),
    });
  } catch (e) {
    if (signal?.aborted) {
      throw e;
    }
    throw new ProviderError('The service could not be reached from this page');
  }
  if (r.status === 401 || r.status === 403) {
    throw new ProviderError('The service refused this key', { code: 'key' });
  }
  if (!r.ok) {
    throw new ProviderError(`The service answered with an error (${r.status})`);
  }
  return r.json();
};
export const dataURL = async (m: MediaRef): Promise<string> => {
  const f = await fileOf(m);
  return `data:${f.type || 'image/png'};base64,${await base64(f)}`;
};
export const named = (m: CloudModel): { model: string; label: string } => ({ model: m.id, label: m.label });
/** Five minutes at a time unless told otherwise, as MP3: some of those companies take nothing else, and it keeps requests small. */
export async function written(
  audio: MediaRef,
  ctx: RunContext,
  hear: (
    sound: Blob,
  ) => Promise<{ text: string; chunks?: { text: string; timestamp: [number, number | null] }[] }>,
  piece = 300,
): Promise<Result> {
  const from = audio.start ?? 0;
  const until = audio.end ?? audio.duration ?? Infinity;
  const words: Word[] = [];
  const segments: Word[] = [];
  let text = '';
  // A server can't cut or convert sound, so the file goes whole and as it is.
  if (typeof OfflineAudioContext === 'undefined') {
    const r = await hear(await fileOf(audio));
    const list = (r.chunks ?? [])
      .map((c) => ({
        text: c.text.trim(),
        start: c.timestamp[0] ?? 0,
        end: c.timestamp[1] ?? c.timestamp[0] ?? 0,
      }))
      .filter((w) => w.text);
    return {
      text: r.text.trim(),
      data: list.length && !list.some((w) => /\s/.test(w.text)) ? { words: list } : { segments: list },
    };
  }
  for (let at = from; at < until - 0.05; at += piece) {
    const end = Math.min(until, at + piece);
    const part = await soundPart({ ...audio, start: at, end }, { rate: 16000 });
    const r = await hear(await mp3(part.wav));
    const move = at - from;
    text += `${text ? ' ' : ''}${r.text.trim()}`;
    const list = (r.chunks ?? [])
      .map((c) => ({
        text: c.text.trim(),
        start: move + (c.timestamp[0] ?? 0),
        end: move + (c.timestamp[1] ?? c.timestamp[0] ?? 0),
      }))
      .filter((w) => w.text);
    (list.some((w) => /\s/.test(w.text)) ? segments : words).push(...list);
    if (!list.length && r.text.trim()) {
      segments.push({ text: r.text.trim(), start: move, end: move + part.duration });
    }
    if (part.duration < end - at - 1) {
      break;
    }
    if (Number.isFinite(until)) {
      ctx.progress((end - from) / (until - from));
    }
  }
  return {
    text,
    data:
      words.length && !segments.length
        ? { words }
        : { segments: [...segments, ...words].sort((a, b) => a.start - b.start) },
  };
}
async function mp3(wav: Blob): Promise<Blob> {
  const M = await import('mediabunny');
  if (!(await M.canEncodeAudio('mp3'))) {
    (await import('@mediabunny/mp3-encoder')).registerMp3Encoder();
  }
  const input = new M.Input({ source: new M.BlobSource(wav), formats: M.ALL_FORMATS });
  const target = new M.BufferTarget();
  const output = new M.Output({ format: new M.Mp3OutputFormat(), target });
  const job = await M.Conversion.init({ input, output, audio: { codec: 'mp3', bitrate: 64000 } });
  await job.execute();
  return new Blob([target.buffer!], { type: 'audio/mpeg' });
}
