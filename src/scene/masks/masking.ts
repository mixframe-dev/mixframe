/** Making masks, following what they cover, and turning them into a file a model can use. */
import { EngineError } from '../../core/errors';
import type { Edits } from '../edits';
import type { SceneEngine } from '../engine';
import { center, ellipse, fitOf, maskMatrix, masksOf, pointsOf, rectangle } from './mask';
import { move, STILL, toGray, Tracker } from './tracker';
import type { DesignBlockId, Keyframe, Point } from '../document/types';

type Id = DesignBlockId;
export type MaskShape = 'rectangle' | 'ellipse' | 'path';
export interface TrackOptions {
  /** Page time to start from. Default: the playhead. */
  from?: number;
  direction?: 'forward' | 'backward' | 'both';
  signal?: AbortSignal;
  progress?: (done: number) => void;
}

export class Masks {
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {}

  private get b() {
    return this.engine.block;
  }

  private get ev() {
    return this.engine.runtime.evaluator;
  }

  list(clip: Id): Id[] {
    return masksOf(this.ev, clip);
  }

  /** Points run from 0 to 1 across the clip. */
  add(clip: Id, shape: MaskShape = 'rectangle', points?: Point[], values: Record<string, unknown> = {}): Id {
    if (!this.b.supportsModifiers(clip)) {
      throw new EngineError('Only clips with a picture can have a mask');
    }
    const m = this.b.createModifier('mask', true);
    this.b.setStruct(
      m,
      'modifier/mask/path',
      points ?? (shape === 'ellipse' ? this.round(clip) : shape === 'rectangle' ? rectangle() : []),
    );
    for (const [k, v] of Object.entries(values)) {
      if (v !== undefined) {
        this.engine.asset.setAny(m, `modifier/mask/${k}`, v);
      }
    }
    this.b.appendModifier(clip, m);
    return m;
  }

  /** A circle in pixels, whatever the clip's proportions. */
  private round(clip: Id): Point[] {
    const { width, height } = this.ev.size(clip, this.edits.now());
    const r = Math.min(width, height) * 0.3;
    return ellipse(0.5, 0.5, r / (width || 1), r / (height || 1));
  }

  remove(clip: Id, mask: Id): void {
    const i = this.b.getModifiers(clip).indexOf(mask);
    if (i >= 0) {
      this.b.removeModifier(clip, i);
    }
  }

  /** Follow what is under a mask through the footage and keyframe the mask's place, turn and size. */
  async track(clip: Id, mask: Id, o: TrackOptions = {}): Promise<{ frames: number; lostAt: number | null }> {
    const { b, ev } = this;
    const media = this.edits.mediaOf(clip);
    if (media === null || b.getType(clip).endsWith('/audio')) {
      throw new EngineError('Only masks on video can follow something');
    }
    if (!this.list(clip).includes(mask)) {
      throw new EngineError('This mask is not on that clip');
    }
    const uri = b.getString(media, 'fill/video/fileURI');
    const sw = b.getInt(media, 'fill/video/width') || 1920;
    const sh = b.getInt(media, 'fill/video/height') || 1080;
    const start = ev.start(clip);
    const length = ev.duration(clip);
    const scene = this.engine.scene.get()!;
    const fps = Math.min(60, b.getFloat(scene, 'scene/frameRate'));
    const now = Math.min(length - 0.001, Math.max(0, (o.from ?? this.edits.now()) - start));
    const { width, height } = ev.size(clip, start + now);
    const tall = Math.min(360, sh);
    const k = tall / sh;
    const fit = fitOf(ev, clip, now, width, height, sw, sh);
    if (Math.abs(fit.rotation) > 1e-3) {
      throw new EngineError('Tracking does not work while the picture is turned inside its clip');
    }
    // Tracked pixels to clip pixels, and the region to watch.
    const sx = fit.w / (sw * k);
    const sy = fit.h / tall;
    const points = pointsOf(ev, mask, now);
    const m0 = maskMatrix(ev, mask, now, width, height, points);
    const region = new Path2DTest(
      points.map((p) => {
        const x = p.x * width;
        const y = p.y * height;
        return [
          (m0[0] * x + m0[2] * y + m0[4] - fit.x) / sx,
          (m0[1] * x + m0[3] * y + m0[5] - fit.y) / sy,
        ] as [number, number];
      }),
    );
    const c = center(points);
    const cx = c.x * width;
    const cy = c.y * height;
    const base = {
      x: ev.num(mask, 'modifier/mask/x', now),
      y: ev.num(mask, 'modifier/mask/y', now),
      r: ev.num(mask, 'modifier/mask/rotation', now),
      kx: ev.num(mask, 'modifier/mask/scaleX', now),
      ky: ev.num(mask, 'modifier/mask/scaleY', now),
    };
    const found = new Map<number, [number, number, number, number, number]>([
      [now, [base.x, base.y, base.r, base.kx, base.ky]],
    ]);
    const runs = (o.direction === 'both' ? ['forward', 'backward'] : [o.direction ?? 'forward']).map((d) => {
      const out: number[] = [now];
      for (let i = 1; ; i++) {
        const t = d === 'forward' ? now + i / fps : now - i / fps;
        if (t > length - 0.002 || t < 0) {
          break;
        }
        out.push(t);
      }
      return out;
    });
    const total = runs.reduce((n, l) => n + l.length, 0);
    let done = 0;
    let lostAt: number | null = null;
    for (const times of runs) {
      const tracker = new Tracker((x, y) => region.has(x, y));
      let turned = 0;
      let last = STILL;
      let pause = performance.now();
      // Backwards, frames are read a second at a time so decoding still runs forwards.
      for await (const { index, image } of times.length > 1 && times[1]! < times[0]! !== ev.reversed(media)
        ? this.reversed(
            uri,
            times.map((t) => ev.sourceAt(media, t)),
            tall,
          )
        : this.engine.runtime.readFrames(
            uri,
            times.map((t) => ev.sourceAt(media, t)),
            tall,
          )) {
        o.signal?.throwIfAborted();
        const { total: s, sure } = tracker.push(toGray(image.data, image.width, image.height));
        if (index === 0 && !sure) {
          throw new EngineError(
            'There is nothing to hold on to under this mask. Cover an area with more detail',
          );
        }
        done++;
        o.progress?.(done / total);
        if (tracker.isLost) {
          lostAt = start + times[index]!;
          break;
        }
        // The angle keeps counting past half a turn.
        const angle = Math.atan2(s.b, s.a) - Math.atan2(last.b, last.a);
        turned += Math.atan2(Math.sin(angle), Math.cos(angle));
        last = s;
        const [px, py] = move(s, (cx + base.x * width - fit.x) / sx, (cy + base.y * height - fit.y) / sy);
        const grow = Math.hypot(s.a, s.b);
        found.set(times[index]!, [
          (px * sx + fit.x - cx) / width,
          (py * sy + fit.y - cy) / height,
          base.r + turned,
          base.kx * grow,
          base.ky * grow,
        ]);
        if (performance.now() - pause > 30) {
          await new Promise((r) => setTimeout(r));
          pause = performance.now();
        }
      }
    }
    const list = [...found].sort((p, q) => p[0] - q[0]);
    const from = list[0]![0];
    const to = list[list.length - 1]![0];
    (['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const).forEach((name, i) => {
      const property = `modifier/mask/${name}`;
      const limit = i < 2 ? 0.4 / (i ? height : width) : i === 2 ? 0.0015 : 0.0015;
      const keys = thin(
        list.map(([t, v]) => [t, v[i]!]),
        limit,
      );
      const kept = b
        .getTimedKeyframes(mask, property)
        .filter((q) => q.time < from - 1e-3 || q.time > to + 1e-3);
      b.setTimedKeyframes(
        mask,
        property,
        [
          ...kept,
          ...keys.map(([time, value]): Keyframe => ({
            time,
            value: { type: 'Float', value },
            easing: { type: 'Preset', preset: 'Linear' },
          })),
        ].sort((p, q) => p.time - q.time),
      );
    });
    return { frames: list.length, lostAt };
  }

  private async *reversed(
    uri: string,
    times: number[],
    height: number,
  ): AsyncGenerator<{ index: number; image: ImageData }> {
    for (let i = 0; i < times.length; i += 30) {
      const part = times.slice(i, i + 30);
      const back: { index: number; image: ImageData }[] = [];
      for await (const f of this.engine.runtime.readFrames(uri, [...part].reverse(), height)) {
        back.push({ index: i + part.length - 1 - f.index, image: f.image });
      }
      yield* back.reverse();
    }
  }

  /** The clip's masks over the part of its file in use, white on black, in the file's own pixels. A picture for stills, a video for footage. */
  async render(
    clip: Id,
    o: { signal?: AbortSignal; onProgress?: (done: number) => void } = {},
  ): Promise<{ blob: Blob; width: number; height: number; duration?: number }> {
    const { b, ev } = this;
    const masks = this.list(clip).filter((m) => b.getBool(m, 'modifier/mask/enabled'));
    if (!masks.length) {
      throw new EngineError('This clip has no mask');
    }
    const media = this.edits.mediaOf(clip);
    const fill = b.getFill(clip)!;
    const still = media === null;
    const size = still
      ? await this.engine.runtime.imageSize(b.getString(fill, 'fill/image/imageFileURI'))
      : {
          width: b.getInt(media, 'fill/video/width') || 1920,
          height: b.getInt(media, 'fill/video/height') || 1080,
        };
    const t0 = this.edits.now();
    const local = still ? Math.min(Math.max(0, t0 - ev.start(clip)), ev.duration(clip)) : 0;
    const box = ev.size(clip, ev.start(clip) + local);
    const fit = fitOf(ev, clip, local, box.width, box.height, size.width, size.height);
    const kx = size.width / fit.w;
    const ky = size.height / fit.h;
    const map = still ? null : ev.remap(media);
    const length = still ? 1 : Math.max(0.05, map!.at(ev.duration(clip)));
    const sheet = this.engine.fresh();
    try {
      sheet.scene.create('Free', {
        styled: true,
        page: { size: { width: size.width, height: size.height }, color: { r: 0, g: 0, b: 0, a: 1 } },
      });
      const B = sheet.block;
      const page = sheet.scene.getCurrentPage()!;
      const g = B.create('graphic', true);
      const white = B.createFill('color', true);
      B.setFloat(
        sheet.scene.get()!,
        'scene/frameRate',
        b.getFloat(this.engine.scene.get()!, 'scene/frameRate'),
      );
      B.setColor(white, 'fill/color/value', { r: 1, g: 1, b: 1, a: 1 });
      B.setShape(g, B.createShape('rect', true));
      B.setFill(g, white);
      B.setSize(g, box.width * kx, box.height * ky);
      B.setPosition(g, -fit.x * kx, -fit.y * ky);
      B.setDuration(g, length);
      B.appendChild(page, g);
      for (const m of masks) {
        const copy = B.createModifier('mask', true);
        const props = this.engine.store.get(m).props;
        for (const [k, v] of Object.entries(props)) {
          sheet.asset.setAny(copy, k, v);
        }
        for (const p of b.getAnimatedProperties(m)) {
          const keys = b.getTimedKeyframes(m, p);
          if (still) {
            sheet.asset.setAny(copy, p, ev.at(m, p, local));
          } else {
            B.setTimedKeyframes(
              copy,
              p,
              keys.map((q) => ({ ...q, time: map!.at(q.time) })),
            );
          }
        }
        const soft = 'modifier/mask/feather';
        const keys = B.getTimedKeyframes(copy, soft);
        B.setFloat(copy, soft, B.getFloat(copy, soft) * kx);
        if (keys.length) {
          B.setTimedKeyframes(
            copy,
            soft,
            keys.map((q) => ({ ...q, value: { type: 'Float', value: (q.value.value as number) * kx } })),
          );
        }
        B.appendModifier(g, copy);
      }
      const blob = still
        ? await B.export(page, { mimeType: 'image/png', time: 0, bare: true })
        : await B.exportVideo(page, {
            bare: true,
            abortSignal: o.signal,
            onProgress: (done, _, all) => o.onProgress?.(done / all),
          });
      return { blob, ...size, ...(still ? {} : { duration: length }) };
    } finally {
      sheet.dispose();
    }
  }
}
/** Point-in-polygon for the region under a mask. */
class Path2DTest {
  constructor(private readonly p: [number, number][]) {}
  has(x: number, y: number): boolean {
    let inside = false;
    for (let i = 0, j = this.p.length - 1; i < this.p.length; j = i++) {
      const [ax, ay] = this.p[i]!;
      const [bx, by] = this.p[j]!;
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
        inside = !inside;
      }
    }
    return inside;
  }
}
/** Drop keys that sit on a straight line between their neighbors. */
export function thin(list: [number, number][], limit: number): [number, number][] {
  if (list.length < 3) {
    return list;
  }
  const keep = new Set([0, list.length - 1]);
  const work: [number, number][] = [[0, list.length - 1]];
  while (work.length) {
    const [a, b] = work.pop()!;
    const [ta, va] = list[a]!;
    const [tb, vb] = list[b]!;
    let worst = limit;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const e = Math.abs(list[i]![1] - (va + ((vb - va) * (list[i]![0] - ta)) / (tb - ta)));
      if (e > worst) {
        worst = e;
        at = i;
      }
    }
    if (at > 0) {
      keep.add(at);
      work.push([a, at], [at, b]);
    }
  }
  return list.filter((_, i) => keep.has(i));
}
