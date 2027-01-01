/** Zip files, stored without compression: footage doesn't shrink, and nothing has to fit in memory. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) {
    n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  }
  return n >>> 0;
});
const crcOf = (crc: number, b: Uint8Array): number => {
  for (let i = 0; i < b.length; i++) {
    crc = TABLE[(crc ^ b[i]!) & 255]! ^ (crc >>> 8);
  }
  return crc;
};
const BIG = 0xffffffff;
const bytes = (size: number, fill: (v: DataView) => void): Uint8Array<ArrayBuffer> => {
  const b = new Uint8Array(size);
  fill(new DataView(b.buffer));
  return b;
};
export async function zip(
  entries: { name: string; data: Blob | string }[],
  o: { signal?: AbortSignal; progress?(done: number, total: number): void } = {},
): Promise<Blob> {
  const parts: BlobPart[] = [];
  const index: BlobPart[] = [];
  const all = entries.map((e) => ({
    name: new TextEncoder().encode(e.name),
    blob: typeof e.data === 'string' ? new Blob([e.data]) : e.data,
  }));
  const total = all.reduce((s, e) => s + e.blob.size, 0);
  const now = new Date();
  const clock = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let at = 0;
  let done = 0;
  let listed = 0;
  for (const { name, blob } of all) {
    let crc = BIG;
    const reader = blob.stream().getReader();
    for (;;) {
      o.signal?.throwIfAborted();
      const { done: end, value } = await reader.read();
      if (end) {
        break;
      }
      crc = crcOf(crc, value);
      done += value.length;
      o.progress?.(done, total);
    }
    crc = (crc ^ BIG) >>> 0;
    const { size } = blob;
    const large = size >= BIG;
    const far = at >= BIG;
    const head = bytes(30 + (large ? 20 : 0), (v) => {
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, large ? 45 : 20, true);
      v.setUint16(6, 0x800, true);
      v.setUint16(10, clock, true);
      v.setUint16(12, day, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, large ? BIG : size, true);
      v.setUint32(22, large ? BIG : size, true);
      v.setUint16(26, name.length, true);
      v.setUint16(28, large ? 20 : 0, true);
      if (large) {
        v.setUint16(30, 1, true);
        v.setUint16(32, 16, true);
        v.setBigUint64(34, BigInt(size), true);
        v.setBigUint64(42, BigInt(size), true);
      }
    });
    parts.push(head.slice(0, 30), name, head.slice(30), blob);
    const extra: bigint[] = [...(large ? [BigInt(size), BigInt(size)] : []), ...(far ? [BigInt(at)] : [])];
    const room = extra.length ? 4 + extra.length * 8 : 0;
    const entry = bytes(46 + room, (v) => {
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(4, 45, true);
      v.setUint16(6, room ? 45 : 20, true);
      v.setUint16(8, 0x800, true);
      v.setUint16(12, clock, true);
      v.setUint16(14, day, true);
      v.setUint32(16, crc, true);
      v.setUint32(20, large ? BIG : size, true);
      v.setUint32(24, large ? BIG : size, true);
      v.setUint16(28, name.length, true);
      v.setUint16(30, room, true);
      v.setUint32(42, far ? BIG : at, true);
      if (room) {
        v.setUint16(46, 1, true);
        v.setUint16(48, room - 4, true);
        extra.forEach((x, i) => v.setBigUint64(50 + i * 8, x, true));
      }
    });
    index.push(entry.slice(0, 46), name, entry.slice(46));
    listed += entry.length + name.length;
    at += head.length + name.length + size;
  }
  const huge = at >= BIG || listed >= BIG;
  const count = all.length;
  if (huge) {
    index.push(
      bytes(76, (v) => {
        v.setUint32(0, 0x06064b50, true);
        v.setBigUint64(4, 44n, true);
        v.setUint16(12, 45, true);
        v.setUint16(14, 45, true);
        v.setBigUint64(24, BigInt(count), true);
        v.setBigUint64(32, BigInt(count), true);
        v.setBigUint64(40, BigInt(listed), true);
        v.setBigUint64(48, BigInt(at), true);
        v.setUint32(56, 0x07064b50, true);
        v.setBigUint64(64, BigInt(at + listed), true);
        v.setUint32(72, 1, true);
      }),
    );
  }
  index.push(
    bytes(22, (v) => {
      v.setUint32(0, 0x06054b50, true);
      v.setUint16(8, count, true);
      v.setUint16(10, count, true);
      v.setUint32(12, huge ? BIG : listed, true);
      v.setUint32(16, huge ? BIG : at, true);
    }),
  );
  return new Blob([...parts, ...index], { type: 'application/zip' });
}
/** The files in a zip, each read only when asked for. */
export async function unzip(file: Blob): Promise<{ name: string; blob(): Promise<Blob> }[]> {
  const view = async (from: number, to: number): Promise<DataView> =>
    new DataView(await file.slice(from, to).arrayBuffer());
  const bad = (): never => {
    throw new Error('This zip file is damaged');
  };
  const tail = await view(Math.max(0, file.size - 65557), file.size);
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) {
    e--;
  }
  if (e < 0) {
    bad();
  }
  let at = tail.getUint32(e + 16, true);
  let size = tail.getUint32(e + 12, true);
  if ((at === BIG || size === BIG) && e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50) {
    const p = Number(tail.getBigUint64(e - 12, true));
    const big = await view(p, p + 56);
    size = Number(big.getBigUint64(40, true));
    at = Number(big.getBigUint64(48, true));
  }
  if (at + size > file.size) {
    bad();
  }
  const v = await view(at, at + size);
  const out: { name: string; blob(): Promise<Blob> }[] = [];
  for (let p = 0; p + 46 <= v.byteLength && v.getUint32(p, true) === 0x02014b50;) {
    const method = v.getUint16(p + 10, true);
    const n = v.getUint16(p + 28, true);
    const x = v.getUint16(p + 30, true);
    const c = v.getUint16(p + 32, true);
    const full = v.getUint32(p + 24, true);
    const name = new TextDecoder().decode(new Uint8Array(v.buffer, v.byteOffset + p + 46, n));
    let packed = v.getUint32(p + 20, true);
    let offset = v.getUint32(p + 42, true);
    for (let q = p + 46 + n; q + 4 <= p + 46 + n + x; q += 4 + v.getUint16(q + 2, true)) {
      if (v.getUint16(q, true) === 1) {
        let r = q + 4;
        if (full === BIG) {
          r += 8;
        }
        if (packed === BIG) {
          packed = Number(v.getBigUint64(r, true));
          r += 8;
        }
        if (offset === BIG) {
          offset = Number(v.getBigUint64(r, true));
        }
      }
    }
    if (!name.endsWith('/')) {
      out.push({
        name,
        blob: async () => {
          const head = await view(offset, offset + 30);
          if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) {
            bad();
          }
          const from = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
          const data = file.slice(from, from + packed);
          if (method === 0) {
            return data;
          }
          if (method !== 8) {
            throw new Error(`${name} is packed in a way that can’t be read here`);
          }
          return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
        },
      });
    }
    p += 46 + n + x + c;
  }
  return out;
}
