/** Both engines on one page. Each case is one function, run in both, so the calls are the same to the letter. */
import { CreativeEngine } from '../../src/engine.entry';
// @ts-ignore Installed only here.
import Reference from '@cesdk/engine';
import { cases } from './cases';

type Engine = any;
const make: Record<'own' | 'reference', () => Promise<Engine>> = {
  own: async () => (CreativeEngine as Engine).init({}),
  reference: async () => Reference.init({ baseURL: new URL('./assets/', location.href).href }),
};
const kept: Record<string, Promise<Engine>> = {};
const engine = (which: 'own' | 'reference'): Promise<Engine> => (kept[which] ??= make[which]());

/** What a case returns: plain values, and pictures by name. */
async function run(
  name: string,
  which: 'own' | 'reference',
): Promise<{ value: unknown; pictures: Record<string, string> } | { error: string }> {
  const e = await engine(which);
  const c = cases.find((x) => x.name === name)!;
  const pictures: Record<string, string> = {};
  try {
    const scene = e.scene.create('Free');
    const page = e.block.create('page');
    e.block.appendChild(scene, page);
    e.block.setWidth(page, 640);
    e.block.setHeight(page, 360);
    e.block.setDuration(page, 10);
    const value = await c.run({
      e,
      B: e.block,
      page,
      which,
      // The other engine lays things out when it draws.
      settle: async () => {
        if (which === 'reference') {
          await e.block.export(page, { mimeType: 'image/png', targetWidth: 64, targetHeight: 36 });
        } else {
          await Promise.resolve();
        }
        await new Promise((ok) => setTimeout(ok, 30));
      },
      /** The page at a time, 640 wide. */
      async picture(label: string, at = 0) {
        e.block.setPlaybackTime(page, at);
        const f = await e.block.export(page, { mimeType: 'image/png', targetWidth: 640, targetHeight: 360 });
        pictures[label] = await new Promise((ok) => {
          const r = new FileReader();
          r.onload = () => ok(String(r.result));
          r.readAsDataURL(f);
        });
      },
      graphic(shape = 'rect', x = 200, y = 100, w = 200, h = 150, color = [0.2, 0.5, 1]) {
        const g = e.block.create('graphic');
        e.block.setShape(g, e.block.createShape(shape));
        const f = e.block.createFill('color');
        e.block.setColor(f, 'fill/color/value', { r: color[0], g: color[1], b: color[2], a: 1 });
        e.block.setFill(g, f);
        e.block.setWidth(g, w);
        e.block.setHeight(g, h);
        e.block.setPositionX(g, x);
        e.block.setPositionY(g, y);
        e.block.setDuration(g, 5);
        e.block.appendChild(page, g);
        return g;
      },
    });
    return { value: JSON.parse(JSON.stringify(value ?? null)), pictures };
  } catch (x) {
    return { error: String((x as Error)?.message ?? x) };
  }
}

const W = 640;
const H = 360;
async function pixels(url: string): Promise<Uint8ClampedArray> {
  const i = await createImageBitmap(await (await fetch(url)).blob());
  const g = new OffscreenCanvas(W, H).getContext('2d')!;
  g.drawImage(i, 0, 0, W, H);
  return g.getImageData(0, 0, W, H).data;
}
/** Where the other engine puts its mark: everything that isn't the plain color of an empty page, and a little around it. */
let mark: Uint8Array | null = null;
async function marked(): Promise<Uint8Array> {
  if (mark) {
    return mark;
  }
  const e = await engine('reference');
  const m = new Uint8Array(W * H);
  for (const v of [0, 1]) {
    const scene = e.scene.create('Free');
    const page = e.block.create('page');
    e.block.appendChild(scene, page);
    e.block.setWidth(page, W);
    e.block.setHeight(page, H);
    const f = e.block.createFill('color');
    e.block.setColor(f, 'fill/color/value', { r: v, g: v, b: v, a: 1 });
    e.block.setFill(page, f);
    const d = await pixels(
      URL.createObjectURL(
        await e.block.export(page, { mimeType: 'image/png', targetWidth: W, targetHeight: H }),
      ),
    );
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const k = (y * W + x) * 4;
        if (Math.max(...[0, 1, 2].map((c) => Math.abs(d[k + c]! - v * 255))) > 3) {
          for (let b = -3; b <= 3; b++) {
            for (let a = -3; a <= 3; a++) {
              if (x + a >= 0 && x + a < W && y + b >= 0 && y + b < H) {
                m[(y + b) * W + x + a] = 1;
              }
            }
          }
        }
      }
    }
  }
  return (mark = m);
}
function differences(a: unknown, b: unknown, within: number, at = ''): string[] {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= within ? [] : [`${at || 'value'}: ${a}, there ${b}`];
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) =>
      differences((a as any)[k], (b as any)[k], within, at ? `${at}.${k}` : k),
    );
  }
  return JSON.stringify(a) === JSON.stringify(b)
    ? []
    : [`${at || 'value'}: ${JSON.stringify(a)}, there ${JSON.stringify(b)}`];
}
async function compare(
  name: string,
): Promise<{ ok: boolean; why: string[]; note?: string; pictures: Record<string, string> }> {
  const c = cases.find((x) => x.name === name)!;
  const there = await run(name, 'reference');
  const here = await run(name, 'own');
  const pictures: Record<string, string> = {};
  const why: string[] = [];
  const notes: string[] = [];
  if ('error' in there) {
    return { ok: false, why: [`the other engine refuses: ${there.error}`], pictures };
  }
  if ('error' in here) {
    return { ok: false, why: [`refused here: ${here.error}`], pictures };
  }
  why.push(...differences(here.value, there.value, c.within ?? 1e-3));
  const m = await marked();
  for (const k of Object.keys(there.pictures)) {
    const a = await pixels(here.pictures[k]!);
    const b = await pixels(there.pictures[k]!);
    const g = new OffscreenCanvas(W, H * 3);
    const x = g.getContext('2d')!;
    const d = x.createImageData(W, H);
    let off = 0;
    let all = 0;
    for (let i = 0; i < W * H; i++) {
      const p = i * 4;
      d.data[p + 3] = 255;
      if (m[i]) {
        d.data[p] = d.data[p + 1] = d.data[p + 2] = 40;
        continue;
      }
      all++;
      // An edge may fall half a pixel to the side: a pixel is fine when something like it is right beside.
      let least = 255;
      const px = i % W;
      const py = (i / W) | 0;
      for (let v = -1; v <= 1 && least > 24; v++) {
        for (let u = -1; u <= 1; u++) {
          const q = (Math.min(H - 1, Math.max(0, py + v)) * W + Math.min(W - 1, Math.max(0, px + u))) * 4;
          least = Math.min(
            least,
            Math.max(
              Math.abs(a[p]! - b[q]!),
              Math.abs(a[p + 1]! - b[q + 1]!),
              Math.abs(a[p + 2]! - b[q + 2]!),
            ),
          );
        }
      }
      if (least > 24) {
        off++;
        d.data[p] = 255;
      } else {
        d.data[p] = d.data[p + 1] = d.data[p + 2] = least * 4;
      }
    }
    const share = (off / all) * 100;
    notes.push(`${k} ${share.toFixed(2)}%`);
    if (share > (c.alike ?? 1)) {
      why.push(`${k}: ${share.toFixed(2)}% of the picture looks different, ${c.alike ?? 1}% is allowed`);
    }
    x.putImageData(new ImageData(a as never, W, H), 0, 0);
    x.putImageData(new ImageData(b as never, W, H), 0, H);
    x.putImageData(d, 0, H * 2);
    pictures[k] = await new Promise(async (ok) => {
      const f = new FileReader();
      f.onload = () => ok(String(f.result));
      f.readAsDataURL(await g.convertToBlob({ type: 'image/png' }));
    });
  }
  return { ok: !why.length, why: why.slice(0, 8), note: notes.join(', '), pictures };
}
Object.assign(window, {
  engine,
  run,
  compare,
  about: async () => ({
    cases: cases.map(({ name, differs }) => ({ name, differs })),
    marked: ((await marked()).reduce((s, v) => s + v, 0) / (W * H)) * 100,
  }),
});
