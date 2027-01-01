/** Cut a media file down to the part a timeline uses, by copying: nothing is encoded again, so not a pixel changes. */
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  FlacOutputFormat,
  Input,
  MkvOutputFormat,
  MovOutputFormat,
  Mp3OutputFormat,
  Mp4OutputFormat,
  OggOutputFormat,
  Output,
  type OutputFormat,
  WavOutputFormat,
  WebMOutputFormat,
} from 'mediabunny';
import type { Cut, CutClip, CutFile } from './model';
import { endOf } from './model';
import { canDrop, type Rate } from './time';

export interface Part {
  file: CutFile;
  from: number;
  to: number;
  clips: CutClip[];
}
/** What each file is used for, with `handles` seconds either side. Stretches that touch become one. */
export function partsOf(cut: Cut, handles: number): Part[] {
  const by = new Map<string, Part[]>();
  const done = new Set<Cut>();
  const walk = (c: Cut): void => {
    if (done.has(c)) {
      return;
    }
    done.add(c);
    for (const t of c.tracks) {
      t.clips.forEach((x, i) => {
        if (x.nested) {
          walk(x.nested);
        }
        if (!x.file) {
          return;
        }
        const s = Math.abs(x.speed);
        const use = x.duration * s;
        const prev = t.clips[i - 1];
        const early = prev?.out && Math.abs(endOf(prev) - x.start) < 0.02 ? prev.out.before * s : 0;
        const late = (x.out?.after ?? 0) * s;
        const end = x.file.duration ?? Infinity;
        by.set(x.file.id, [
          ...(by.get(x.file.id) ?? []),
          {
            file: x.file,
            from: Math.max(0, (x.speed < 0 ? x.in - use : x.in) - early - handles),
            to: Math.min(end, (x.speed < 0 ? x.in : x.in + use) + late + handles + 0.05),
            clips: [x],
          },
        ]);
      });
    }
  };
  walk(cut);
  return [...by.values()].flatMap((list) =>
    list
      .sort((a, b) => a.from - b.from)
      .reduce<Part[]>((out, p) => {
        const last = out[out.length - 1];
        if (last && p.from <= last.to + 0.5) {
          last.to = Math.max(last.to, p.to);
          last.clips.push(...p.clips);
        } else {
          out.push(p);
        }
        return out;
      }, []),
  );
}
const formatOf = (name: string): OutputFormat | null => {
  const e = name.split('.').pop()!.toLowerCase();
  return e === 'mov'
    ? new MovOutputFormat({ fastStart: false })
    : /^(mp4|m4v|m4a)$/.test(e)
      ? new Mp4OutputFormat({ fastStart: false })
      : e === 'webm'
        ? new WebMOutputFormat()
        : e === 'mkv'
          ? new MkvOutputFormat()
          : e === 'wav'
            ? new WavOutputFormat()
            : e === 'mp3'
              ? new Mp3OutputFormat()
              : e === 'flac'
                ? new FlacOutputFormat()
                : e === 'ogg'
                  ? new OggOutputFormat()
                  : null;
};

/** Null when this file can't be cut without encoding it again. `from` in the result is where it really starts: the last full picture before the part asked for. */
export async function trimFile(
  source: Blob,
  name: string,
  from: number,
  to: number,
  code: { start: number; rate: Rate; reel?: string } | null,
  signal?: AbortSignal,
): Promise<{ blob: Blob; from: number; to: number; stamped: boolean } | null> {
  const format = formatOf(name);
  if (!format) {
    return null;
  }
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(source) });
  try {
    const video = await input.getPrimaryVideoTrack();
    const sounds = await input.getAudioTracks();
    const target = new BufferTarget();
    const output = new Output({ format, target });
    if ((video && !video.codec) || sounds.some((t) => !t.codec) || (!video && !sounds.length)) {
      return null;
    }
    const pictures = video && new EncodedPacketSink(video);
    const key =
      pictures &&
      ((await pictures.getKeyPacket(from, { verifyKeyPackets: true })) ??
        (await pictures.getFirstKeyPacket()));
    if (video && !key) {
      return null;
    }
    let base = key ? key.timestamp : from;
    let until = to;
    const firsts = await Promise.all(
      sounds.map(async (t) => {
        const sink = new EncodedPacketSink(t);
        return { t, sink, first: (await sink.getPacket(base)) ?? (await sink.getFirstPacket()) };
      }),
    );
    if (!video && firsts[0]?.first) {
      base = Math.max(0, firsts[0].first.timestamp);
    }
    const jobs: (() => Promise<void>)[] = [];
    if (video && pictures && key) {
      const out = new EncodedVideoPacketSource(video.codec!);
      const config = await video.getDecoderConfig();
      output.addVideoTrack(out, { rotation: video.rotation });
      jobs.push(async () => {
        let top = -Infinity;
        let first = true;
        for await (const p of pictures.packets(key)) {
          signal?.throwIfAborted();
          // Pictures stored after the first but shown before it need footage that isn't coming along.
          if (p.timestamp < base - 1e-6) {
            continue;
          }
          // Stop only at a new latest picture, so none before it is missing.
          if (p.timestamp > top && top + p.duration >= to) {
            break;
          }
          top = Math.max(top, p.timestamp);
          until = Math.max(until, p.timestamp + p.duration);
          await out.add(
            p.clone({ timestamp: p.timestamp - base }),
            first && config ? { decoderConfig: config } : undefined,
          );
          first = false;
        }
        out.close();
      });
    }
    for (const { t, sink, first } of firsts) {
      const out = new EncodedAudioPacketSource(t.codec!);
      const config = await t.getDecoderConfig();
      output.addAudioTrack(out);
      jobs.push(async () => {
        let start = true;
        if (first) {
          for await (const p of sink.packets(first)) {
            signal?.throwIfAborted();
            if (p.timestamp < base - 1e-6) {
              continue;
            }
            if (p.timestamp >= to) {
              break;
            }
            await out.add(
              p.clone({ timestamp: p.timestamp - base }),
              start && config ? { decoderConfig: config } : undefined,
            );
            start = false;
          }
        }
        out.close();
      });
    }
    await output.start();
    await Promise.all(jobs.map((j) => j()));
    await output.finalize();
    let data = new Uint8Array(target.buffer!);
    let stamped = false;
    if (code && video && /\.(mov|mp4|m4v)$/i.test(name)) {
      const s = stamp(
        data,
        Math.round((code.start + base) * code.rate.fps),
        Math.max(1, Math.round((until - base) * code.rate.fps)),
        code.rate,
        code.reel,
      );
      if (s) {
        data = s;
        stamped = true;
      }
    }
    return { blob: new Blob([data], { type: source.type }), from: base, to: until, stamped };
  } finally {
    input.dispose();
  }
}

const join = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const u32 = (...v: number[]): Uint8Array => {
  const b = new Uint8Array(v.length * 4);
  const d = new DataView(b.buffer);
  v.forEach((x, i) => d.setUint32(i * 4, x >>> 0));
  return b;
};
const u16 = (...v: number[]): Uint8Array => {
  const b = new Uint8Array(v.length * 2);
  const d = new DataView(b.buffer);
  v.forEach((x, i) => d.setUint16(i * 2, x));
  return b;
};
const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const box = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const body = join(...parts);
  return join(u32(body.length + 8), text(type), body);
};
/** Add a timecode track to a finished MOV or MP4 whose index is at the end. Null if the file is laid out some other way. */
export function stamp(
  file: Uint8Array,
  frame: number,
  frames: number,
  rate: Rate,
  reel = '',
): Uint8Array<ArrayBuffer> | null {
  const v = new DataView(file.buffer, file.byteOffset, file.length);
  const name = (at: number): string => String.fromCharCode(...file.subarray(at + 4, at + 8));
  const list = (from: number, to: number): { type: string; at: number; size: number }[] => {
    const out = [];
    for (let at = from; at + 8 <= to;) {
      const n = v.getUint32(at);
      const size = n === 1 ? Number(v.getBigUint64(at + 8)) : n;
      if (size < 8 || at + size > to) {
        break;
      }
      out.push({ type: name(at), at, size });
      at += size;
    }
    return out;
  };
  const top = list(0, file.length);
  const moov = top[top.length - 1];
  if (moov?.type !== 'moov' || moov.at + moov.size !== file.length) {
    return null;
  }
  const inside = list(moov.at + 8, file.length);
  const mvhd = inside.find((b) => b.type === 'mvhd');
  const video = inside.find((b) => {
    if (b.type !== 'trak') {
      return false;
    }
    const mdia = list(b.at + 8, b.at + b.size).find((x) => x.type === 'mdia');
    const hdlr = mdia && list(mdia.at + 8, mdia.at + mdia.size).find((x) => x.type === 'hdlr');
    return !!hdlr && String.fromCharCode(...file.subarray(hdlr.at + 16, hdlr.at + 20)) === 'vide';
  });
  if (!mvhd || !video) {
    return null;
  }
  const long = file[mvhd.at + 8] === 1;
  const scale = v.getUint32(mvhd.at + (long ? 28 : 20));
  const nextAt = mvhd.at + mvhd.size - 4;
  const id = v.getUint32(nextAt);
  const step = rate.ntsc ? 1001 : 1000;
  const clock = rate.base * 1000;
  const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
  const label = text(reel);
  const make = (offset: number): Uint8Array =>
    box(
      'trak',
      box(
        'tkhd',
        u32(3, 0, 0, id, 0, Math.round((frames * step * scale) / clock), 0, 0),
        u16(0, 0, 0, 0),
        matrix,
        u32(0, 0),
      ),
      box(
        'mdia',
        box('mdhd', u32(0, 0, 0, clock, frames * step), u16(0x55c4, 0)),
        box('hdlr', u32(0), text('mhlrtmcd'), u32(0, 0, 0), new Uint8Array([0])),
        box(
          'minf',
          box(
            'gmhd',
            box('gmin', u32(0), u16(0x40, 0x8000, 0x8000, 0x8000, 0, 0)),
            box(
              'tmcd',
              box('tcmi', u32(0), u16(0, 0, 12, 0, 0, 0, 0, 0xffff, 0xffff, 0xffff), new Uint8Array([0])),
            ),
          ),
          box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
          box(
            'stbl',
            box(
              'stsd',
              u32(0, 1),
              box(
                'tmcd',
                new Uint8Array(6),
                u16(1),
                u32(0, canDrop(rate) ? 1 : 0, clock, step),
                new Uint8Array([rate.base & 255, 0]),
                ...(label.length ? [box('name', u16(label.length, 0), label)] : []),
              ),
            ),
            box('stts', u32(0, 1, 1, frames * step)),
            box('stsc', u32(0, 1, 1, 1, 1)),
            box('stsz', u32(0, 4, 1)),
            box('stco', u32(0, 1, offset)),
          ),
        ),
      ),
    );
  const link = box('tref', box('tmcd', u32(id)));
  const size = make(0).length + link.length;
  const grown = moov.size + size;
  const offset = moov.at + grown + 8;
  // Everything already in the file stays where it was; the one timecode sample goes after the index.
  if (offset > 0xffffffff) {
    return null;
  }
  const head = file.slice(moov.at, video.at + 8);
  const rest = file.slice(video.at + 8, video.at + video.size);
  const tail = file.slice(video.at + video.size);
  const index = join(head, rest, link, tail, make(offset));
  const d = new DataView(index.buffer);
  d.setUint32(0, grown);
  d.setUint32(video.at - moov.at, video.size + link.length);
  d.setUint32(nextAt - moov.at + (nextAt > video.at ? link.length : 0), id + 1);
  return join(file.subarray(0, moov.at), index, box('mdat', u32(frame)));
}
