/** Decodes the player's sound on a thread of its own. On the page's thread it takes turns with drawing, a small piece for each frame, which is too slow once a picture is heavy. */
import type { AudioSourceFactory, AudioTrackSource } from '@miraiclip/renderer';
import { ALL_FORMATS, EncodedPacketSink, Input } from 'mediabunny';
import { reach, sourceOf } from '../../media/file';
import { splitTrack } from '../../scene/sound/soundtracks';

interface Packet {
  t: number;
  d: number;
  data: ArrayBuffer;
}
interface Piece {
  t: number;
  rate: number;
  channels: Float32Array<ArrayBuffer>[];
}
type Answer = { id: number } & (Piece | { end: true } | { error: string });

/** Either end of the line to a decoder. */
interface Port {
  onmessage: ((e: MessageEvent) => unknown) | null;
  postMessage(m: unknown, give?: Transferable[]): void;
}
/** What runs over there. It has no imports, so it can start from its own text. */
function thread(port: Port): void {
  const readers = new Map<
    number,
    { decoder: AudioDecoder; parts: Float32Array[][]; t: number; frames: number; rate: number }
  >();
  const post = (m: unknown, give: Transferable[] = []): void => port.postMessage(m, give);
  const send = (id: number): void => {
    const r = readers.get(id);
    if (!r || !r.frames) {
      return;
    }
    const channels = r.parts[0]!.map((_, c) => {
      const out = new Float32Array(r.frames);
      let at = 0;
      for (const p of r.parts) {
        out.set(p[c]!, at);
        at += p[c]!.length;
      }
      return out;
    });
    post(
      { id, t: r.t, rate: r.rate, channels },
      channels.map((c) => c.buffer),
    );
    r.parts = [];
    r.frames = 0;
  };
  // Not every browser has a decoder over here, even with one on the page.
  port.postMessage({ id: 0, ok: typeof AudioDecoder !== 'undefined' });
  port.onmessage = async ({
    data: m,
  }: MessageEvent<{
    id: number;
    open?: AudioDecoderConfig;
    packets?: Packet[];
    end?: boolean;
    close?: boolean;
  }>) => {
    const { id } = m;
    try {
      if (m.open) {
        const decoder = new AudioDecoder({
          output: (d) => {
            const r = readers.get(id);
            if (!r) {
              d.close();
              return;
            }
            // A gap, or another layout, starts a new piece.
            if (
              r.frames &&
              (r.rate !== d.sampleRate ||
                r.parts[0]!.length !== d.numberOfChannels ||
                Math.abs(d.timestamp - (r.t + (r.frames / r.rate) * 1e6)) > 2000)
            ) {
              send(id);
            }
            if (!r.frames) {
              r.t = d.timestamp;
              r.rate = d.sampleRate;
            }
            r.parts.push(
              Array.from({ length: d.numberOfChannels }, (_, planeIndex) => {
                const a = new Float32Array(d.numberOfFrames);
                d.copyTo(a, { planeIndex, format: 'f32-planar' });
                return a;
              }),
            );
            r.frames += d.numberOfFrames;
            d.close();
            if (r.frames >= r.rate * 0.16) {
              send(id);
            }
          },
          error: (e) => {
            readers.delete(id);
            post({ id, error: e.message });
          },
        });
        readers.set(id, { decoder, parts: [], t: 0, frames: 0, rate: 0 });
        decoder.configure(m.open);
      }
      const r = readers.get(id);
      for (const p of m.packets ?? []) {
        r?.decoder.decode(
          new EncodedAudioChunk({ type: 'key', timestamp: p.t, duration: p.d, data: p.data }),
        );
      }
      if (m.end && r) {
        await r.decoder.flush();
        send(id);
        post({ id, end: true });
      }
      if (m.close && r) {
        readers.delete(id);
        if (r.decoder.state !== 'closed') {
          r.decoder.close();
        }
      }
    } catch (e) {
      readers.delete(id);
      post({ id, error: String((e as Error).message) });
    }
  };
}
type Decoder = Pick<Port, 'postMessage'>;
let decoder: Promise<Decoder | null> | undefined;
let count = 0;
const listeners = new Map<number, (a: Answer) => void>();
/** The same work on the page's own thread, for browsers whose workers can't decode sound. It still reads well ahead, in batches. */
function here(): Decoder | null {
  if (typeof AudioDecoder === 'undefined') {
    return null;
  }
  const port: Port = { onmessage: null, postMessage: (m) => listeners.get((m as Answer).id)?.(m as Answer) };
  thread(port);
  return { postMessage: (m) => void port.onmessage?.({ data: m } as MessageEvent) };
}
/** The thread, once it has said that it can decode. */
function start(): Promise<Decoder | null> {
  return (decoder ??= new Promise<Decoder | null>((ok) => {
    let w: Worker | null = null;
    const none = (): void => {
      clearTimeout(late);
      w?.terminate();
      ok(without());
    };
    const late = setTimeout(none, 1500);
    try {
      w = new Worker(
        URL.createObjectURL(new Blob([`(${thread.toString()})(self)`], { type: 'text/javascript' })),
      );
      w.onmessage = ({ data }: MessageEvent<Answer | { id: 0; ok: boolean }>) => {
        if (!('ok' in data)) {
          listeners.get(data.id)?.(data);
        } else if (data.ok) {
          clearTimeout(late);
          ok(w);
        } else {
          none();
        }
      };
      // A page may forbid workers.
      w.onerror = none;
    } catch {
      none();
    }
  }));
}
/** Give up on the thread. Whoever waits for it hears so, and carries on with what this returns. */
function without(): Promise<Decoder | null> {
  const d = here();
  decoder = Promise.resolve(d);
  for (const [id, fn] of [...listeners]) {
    fn({ id, error: 'no thread' });
  }
  return decoder;
}
/** How long it may take over what it was given, in ms, before something else does the work. */
const PATIENCE = 1000;
/** Seconds to decode ahead of what has been asked for. */
const AHEAD = 1.5;
export function inBackground(open: AudioSourceFactory): AudioSourceFactory {
  return async (id, src) => {
    const plain = (): ReturnType<AudioSourceFactory> => Promise.resolve(open(id, src));
    const at = typeof src === 'string' ? splitTrack(src) : null;
    if (!at || /^(voice|data):/.test(at.uri) || !(await start())) {
      return plain();
    }
    const input = new Input({
      formats: ALL_FORMATS,
      source: sourceOf(await reach(new URL(at.uri, location.href).href), 8 * 1024 * 1024),
    });
    let track;
    let config: AudioDecoderConfig | null = null;
    try {
      track = at.index < 0 ? await input.getPrimaryAudioTrack() : (await input.getAudioTracks())[at.index];
      config = track && !/^pcm|law$/.test(track.codec ?? '') ? await track.getDecoderConfig() : null;
      if (config && !(await AudioDecoder.isConfigSupported(config)).supported) {
        config = null;
      }
    } catch {
      config = null;
    }
    if (!track || !config) {
      input.dispose();
      return plain();
    }
    const packets = new EncodedPacketSink(track);
    const settings = config;
    let fallback: AudioTrackSource | null = null;
    return {
      dispose: () => {
        input.dispose();
        fallback?.dispose();
      },
      async *chunksFrom(us: number) {
        const w = await start();
        const page = w !== null && !(w instanceof Worker);
        const me = ++count;
        const ready: Answer[] = [];
        const hold: { go: (() => void) | null; wake: (() => void) | null } = { go: null, wake: null };
        let asked = us / 1e6;
        let given = false;
        let open_ = true;
        let reached = us;
        let failed = w === null;
        let sent = 0;
        let waiting = 0;
        const say = (m: object, give: Transferable[] = []): void => w?.postMessage({ id: me, ...m }, give);
        if (w) {
          listeners.set(me, (a) => {
            ready.push(a);
            hold.wake?.();
          });
          say({ open: settings });
          void (async () => {
            try {
              // A little early: a decoder needs a run-up, 80 ms for Opus.
              const first = (await packets.getPacket(us / 1e6 - 0.08)) ?? (await packets.getFirstPacket());
              let batch: Packet[] = [];
              let from = first?.timestamp ?? 0;
              const flush = (): void => {
                if (batch.length) {
                  sent = performance.now();
                  say(
                    { packets: batch },
                    batch.map((p) => p.data),
                  );
                  batch = [];
                }
              };
              if (first) {
                for await (const p of packets.packets(first)) {
                  if (!open_) {
                    return;
                  }
                  const data = p.data.slice().buffer as ArrayBuffer;
                  batch.push({ t: p.microsecondTimestamp, d: p.microsecondDuration, data });
                  if (p.timestamp - from > 0.15) {
                    flush();
                    from = p.timestamp;
                    while (open_ && p.timestamp > asked + AHEAD) {
                      await new Promise<void>((ok) => {
                        hold.go = ok;
                      });
                    }
                  }
                }
              }
              flush();
              if (open_) {
                say({ end: true });
              }
            } catch (e) {
              ready.push({ id: me, error: String((e as Error).message) });
              hold.wake?.();
            }
          })();
        }
        try {
          while (!failed) {
            const a = ready.shift();
            if (!a) {
              waiting ||= performance.now();
              await new Promise<void>((ok) => {
                const t = setTimeout(ok, PATIENCE);
                hold.wake = () => {
                  clearTimeout(t);
                  ok();
                };
              });
              hold.wake = null;
              // Silence for too long. The page's own reader loses nothing by taking over.
              if (!ready.length && sent && performance.now() - Math.max(waiting, sent) >= PATIENCE - 20) {
                failed = true;
                break;
              }
              continue;
            }
            waiting = 0;
            if ('error' in a) {
              failed = true;
              break;
            }
            if ('end' in a) {
              return;
            }
            const length = a.channels[0]!.length;
            const buffer = new AudioBuffer({
              numberOfChannels: a.channels.length,
              length,
              sampleRate: a.rate,
            });
            a.channels.forEach((c, i) => buffer.copyToChannel(c, i));
            const durationUs = Math.round((length / a.rate) * 1e6);
            const end = a.t + durationUs;
            asked = Math.max(asked, end / 1e6);
            hold.go?.();
            hold.go = null;
            if (end <= us) {
              continue;
            }
            given = true;
            reached = end;
            yield { timestampUs: a.t, durationUs, native: buffer };
          }
        } finally {
          open_ = false;
          hold.go?.();
          listeners.delete(me);
          say({ close: true });
        }
        // Whatever went wrong, the sound goes on: from the page's own decoder, or else read piece by piece.
        if (
          w &&
          !page &&
          (await (decoder === undefined ? start() : (await decoder) === w ? without() : decoder))
        ) {
          yield* this.chunksFrom(given ? reached : us);
          return;
        }
        fallback ??= await plain();
        if (fallback) {
          yield* fallback.chunksFrom(given ? reached : us);
        }
      },
    } as AudioTrackSource;
  };
}
