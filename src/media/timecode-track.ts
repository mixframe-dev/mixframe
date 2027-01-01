/** The timecode and reel a camera or editor wrote into a QuickTime or MP4 file. Media libraries skip that track. */
export type ReadBytes = (from: number, to: number) => Promise<Uint8Array | null>;
export function bytesOf(source: Blob | string): ReadBytes {
  if (typeof source !== 'string') {
    return async (from, to) => new Uint8Array(await source.slice(from, to).arrayBuffer());
  }
  return async (from, to) => {
    const r = await fetch(source, { headers: { range: `bytes=${from}-${to - 1}` } });
    // A server that ignores ranges would send the whole film.
    if (r.status !== 206) {
      await r.body?.cancel();
      return null;
    }
    return new Uint8Array(await r.arrayBuffer());
  };
}
export async function readTimecode(
  read: ReadBytes,
): Promise<{ start: number; fps: number; drop: boolean; reel?: string } | null> {
  let moov: DataView | null = null;
  for (let at = 0, i = 0; i < 64; i++) {
    const b = await read(at, at + 16);
    if (!b || b.length < 8) {
      return null;
    }
    const v = new DataView(b.buffer, b.byteOffset, b.length);
    const type = String.fromCharCode(...b.subarray(4, 8));
    const small = v.getUint32(0);
    const size = small === 1 && b.length >= 16 ? Number(v.getBigUint64(8)) : small;
    const head = small === 1 ? 16 : 8;
    if (i === 0 && !/^(ftyp|moov|mdat|wide|free|skip|pnot)$/.test(type)) {
      return null;
    }
    if (type === 'moov') {
      if (size > 64e6) {
        return null;
      }
      const m = await read(at + head, size ? at + size : at + 64e6);
      if (m) {
        moov = new DataView(m.buffer, m.byteOffset, m.length);
      }
      break;
    }
    if (size < 8) {
      return null;
    }
    at += size;
  }
  if (!moov) {
    return null;
  }
  const v = moov;
  const name = (at: number): string =>
    String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  type Box = { type: string; from: number; to: number };
  const boxes = (from: number, to: number): Box[] => {
    const out: Box[] = [];
    for (let at = from; at + 8 <= to;) {
      const n = v.getUint32(at);
      const size = n === 1 ? Number(v.getBigUint64(at + 8)) : n || to - at;
      if (size < 8 || at + size > to) {
        break;
      }
      out.push({ type: name(at + 4), from: at + (n === 1 ? 16 : 8), to: at + size });
      at += size;
    }
    return out;
  };
  const into = (b: Box | undefined, ...path: string[]): Box | undefined =>
    path.reduce<Box | undefined>(
      (x, t) => (x ? boxes(x.from, x.to).find((c) => c.type === t) : undefined),
      b,
    );
  for (const trak of boxes(0, v.byteLength).filter((b) => b.type === 'trak')) {
    const stbl = into(trak, 'mdia', 'minf', 'stbl');
    const stsd = into(stbl, 'stsd');
    if (!stsd || stsd.from + 42 > stsd.to || name(stsd.from + 12) !== 'tmcd') {
      continue;
    }
    // Sample entry: size, type, 6 reserved, data reference, 4 reserved, flags, timescale, frame length, frames a second.
    const e = stsd.from + 8;
    const end = e + v.getUint32(e);
    const drop = (v.getUint32(e + 20) & 1) === 1;
    const scale = v.getUint32(e + 24);
    const step = v.getUint32(e + 28);
    const stco = into(stbl, 'stco');
    const co64 = into(stbl, 'co64');
    const where =
      stco && v.getUint32(stco.from + 4)
        ? v.getUint32(stco.from + 8)
        : co64 && v.getUint32(co64.from + 4)
          ? Number(v.getBigUint64(co64.from + 8))
          : 0;
    const sample = where ? await read(where, where + 4) : null;
    if (!sample || sample.length < 4 || !scale || !step) {
      return null;
    }
    const fps = scale / step;
    const frames = new DataView(sample.buffer, sample.byteOffset, 4).getUint32(0);
    const label = boxes(e + 34, end).find((b) => b.type === 'name');
    const reel =
      label && label.to - label.from > 4
        ? new TextDecoder()
            .decode(new Uint8Array(v.buffer, v.byteOffset + label.from + 4, label.to - label.from - 4))
            .replace(/\0/g, '')
            .trim()
        : '';
    return { start: frames / fps, fps, drop, ...(reel ? { reel } : {}) };
  }
  return null;
}
