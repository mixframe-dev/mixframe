<script setup lang="ts">
/** Filmstrip or waveform for the part of a clip that is on screen. */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { soundOf } from '../../scene/sound/soundtracks';
import type { Mixframe } from '../../editor/sdk';

const props = defineProps<{
  sdk: Mixframe;
  id: number;
  kind: string;
  scale: number;
  left: number;
  width: number;
}>();
const canvas = ref<HTMLCanvasElement>();
const { engine, edits: E } = props.sdk;
const B = engine.block;
const ev = engine.runtime.evaluator;
/** One picture per second of source, shared by every clip cut from the same file. */
interface Film {
  frames: Map<number, HTMLCanvasElement>;
  wanted: Set<number>;
  draw: Set<() => void>;
  busy: boolean;
  /** Goes up when there is more to see. */
  stamp: number;
  image?: HTMLImageElement;
  peaks?: Float32Array;
}
const holder = props.sdk as unknown as { films?: Map<string, Film> };
const films = (holder.films ??= new Map());
let drawn: unknown[] = [];
let request = 0;
let film: Film | null = null;
let uri = '';
const queue = (): void => {
  cancelAnimationFrame(request);
  request = requestAnimationFrame(draw);
};
const refresh = (f: Film): void => {
  f.stamp++;
  for (const d of f.draw) {
    d();
  }
};

/** Pictures of footage that is no longer in view are let go of first. A full screen needs a few hundred. */
const MOST = 1500;
function trimFilms(now: Film): void {
  let n = 0;
  for (const f of films.values()) {
    n += f.frames.size;
  }
  if (n <= MOST) {
    return;
  }
  for (const f of [...films.values()].sort((a, b) => a.draw.size - b.draw.size)) {
    if (f === now) {
      continue;
    }
    for (const k of f.frames.keys()) {
      if (n <= MOST * 0.8) {
        return;
      }
      f.frames.delete(k);
      n--;
    }
  }
  for (const k of now.frames.keys()) {
    if (n <= MOST * 0.8) {
      return;
    }
    now.frames.delete(k);
    n--;
  }
}
function pump(f: Film, src: string, duration: number): void {
  if (f.busy || !f.wanted.size) {
    return;
  }
  f.busy = true;
  const from = Math.min(...f.wanted);
  let n = 1;
  let got = 0;
  while (n < 24 && f.wanted.has(from + n)) {
    n++;
  }
  for (let i = 0; i < n; i++) {
    f.wanted.delete(from + i);
  }
  const finish = (): void => {
    clearTimeout(limit);
    f.busy = false;
    refresh(f);
  };
  const limit = setTimeout(finish, 15000);
  engine.runtime.videoThumbnails(src, 88, from, Math.min(duration, from + n), n, (i, r) => {
    if (r instanceof Error) {
      f.wanted.clear();
      clearTimeout(limit);
      return;
    }
    const c = document.createElement('canvas');
    c.width = r.width;
    c.height = r.height;
    c.getContext('2d')!.putImageData(r, 0, 0);
    f.frames.set(from + i, c);
    trimFilms(f);
    refresh(f);
    if (++got === n) {
      finish();
    }
  });
}
function draw(): void {
  const el = canvas.value;
  if (!el || !B.isValid(props.id)) {
    return;
  }
  const origin = ev.start(props.id) * props.scale;
  const full = ev.duration(props.id) * props.scale;
  const a = Math.max(0, props.left - origin - 200);
  const b = Math.min(full, props.left + props.width - origin + 200);
  const w = b - a;
  const h = el.parentElement!.clientHeight;
  if (w <= 0 || !h) {
    return;
  }
  const ratio = devicePixelRatio || 1;
  // Blocks are replaced when they change, never altered, so the same ones look the same as last time.
  const { blocks } = engine.store.state;
  const me = blocks[props.id]!;
  const now = [
    me,
    me.fill === null ? null : blocks[me.fill],
    a,
    w,
    h,
    ratio,
    full,
    props.kind === 'audio' ? engine.runtime.ducking().get(props.id) : null,
    props.kind === 'audio' ? origin : null,
    props.sdk.ui.model.look,
    props.sdk.ui.model.theme,
    film?.stamp,
  ];
  if (film && drawn.length && now.every((v, i) => v === drawn[i])) {
    return;
  }
  el.style.left = `${a}px`;
  el.style.width = `${w}px`;
  el.width = Math.round(w * ratio);
  el.height = Math.round(h * ratio);
  const g = el.getContext('2d')!;
  g.scale(ratio, ratio);
  const media = E.mediaOf(props.id);
  const audio = props.kind === 'audio';
  const src =
    props.kind === 'image'
      ? B.getString(B.getFill(props.id)!, 'fill/image/imageFileURI')
      : media === null
        ? ''
        : B.getString(media, audio ? 'audio/fileURI' : 'fill/video/fileURI');
  if (src.startsWith('offline:')) {
    return;
  }
  if (src !== uri) {
    film?.draw.delete(queue);
    uri = src;
    film = src
      ? (films.get(src) ?? { frames: new Map(), wanted: new Set(), draw: new Set(), busy: false, stamp: 0 })
      : null;
    if (film) {
      films.set(src, film);
      film.draw.add(queue);
    }
  }
  if (!film) {
    return;
  }
  const f = film;
  now[now.length - 1] = f.stamp;
  drawn = now;
  if (props.kind === 'image') {
    if (!f.image) {
      f.image = new Image();
      f.image.crossOrigin = 'anonymous';
      f.image.onload = () => refresh(f);
      f.image.src = engine.editor.getAbsoluteURI(uri);
    }
    if (!f.image.naturalWidth) {
      return;
    }
    const iw = (h * f.image.naturalWidth) / f.image.naturalHeight;
    for (let px = Math.floor(a / iw) * iw; px < b; px += iw) {
      g.drawImage(f.image, px - a, 0, iw, h);
    }
    return;
  }
  if (media === null) {
    return;
  }
  const map = ev.remap(media);
  const trim = B.getTrimOffset(media);
  const duration = B.getAVResourceTotalDuration(media);
  const back = ev.reversed(media);
  const at = (px: number): number => {
    const s = trim + map.at(px / props.scale);
    return back ? duration - s : s;
  };
  if (!duration) {
    return;
  }
  if (audio) {
    if (!f.peaks) {
      f.peaks = new Float32Array(0);
      engine.runtime.audioPeaks(soundOf(ev, media), duration, 50).then(
        (p) => {
          f.peaks = p;
          refresh(f);
        },
        () => {},
      );
    }
    const p = f.peaks;
    const volume = B.getVolume(media);
    g.fillStyle = getComputedStyle(el).color;
    const tops: number[] = [];
    const mid = h * 0.56;
    if (p.length) {
      for (let px = 0; px <= w; px += 2) {
        const e1 = at(a + px);
        const e2 = at(a + px + 2);
        const i = Math.floor((Math.max(0, Math.min(e1, e2)) % duration) * 50);
        const n = Math.max(1, Math.ceil(Math.abs(e2 - e1) * 50));
        let m = 0;
        for (let k = i; k < i + n && k < p.length; k++) {
          m = Math.max(m, p[k]!);
        }
        tops.push(Math.max(0.75, m * volume * (h - 6) * 0.5));
      }
    }
    // What makes room for other sound shows how it will sound, in front of a shadow of how loud it was.
    const duck = engine.runtime.ducking().get(props.id);
    const start = ev.start(props.id);
    const down = (i: number): number => (duck ? duck.at(start + (a + i * 2) / props.scale) : 1);
    // One continuous shape, its lower half quieter.
    const wave = (k: (i: number) => number, strength: number): void => {
      for (const side of [-1, 1]) {
        g.globalAlpha = strength * (side < 0 ? 1 : 0.42);
        g.beginPath();
        g.moveTo(0, mid);
        tops.forEach((v, i) => g.lineTo(i * 2, mid + side * v * k(i) * (side < 0 ? 1 : 0.8)));
        g.lineTo((tops.length - 1) * 2, mid);
        g.fill();
      }
      g.globalAlpha = 1;
    };
    if (duck) {
      wave(() => 1, 0.28);
    }
    wave(down, 1);
    if (duck) {
      // The fader, in dB: the top is untouched, and the deepest dip comes near the bottom.
      const reach = Math.max(12, duck.depth * 1.25);
      const line = (i: number): number =>
        3 + Math.min(1, (-20 * Math.log10(Math.max(1e-3, down(i)))) / reach) * (h - 7);
      const last = Math.floor(w / 2);
      g.beginPath();
      g.strokeStyle = '#ffd27a';
      g.lineWidth = 1.5;
      for (let i = 0; i <= last; i++) {
        if (i) {
          g.lineTo(i * 2, line(i));
        } else {
          g.moveTo(0, line(0));
        }
      }
      g.stroke();
    }
    return;
  }
  const fill = B.getFill(props.id)!;
  const fw = Math.max(
    20,
    (h * (B.getInt(fill, 'fill/video/width') || 16)) / (B.getInt(fill, 'fill/video/height') || 9),
  );
  for (let px = Math.floor(a / fw) * fw; px < b; px += fw) {
    const second = Math.max(0, Math.min(Math.ceil(duration) - 1, Math.floor(at(px + fw / 2))));
    let c = f.frames.get(second);
    if (!c) {
      f.wanted.add(second);
      for (let d = 1; d < 6 && !c; d++) {
        c = f.frames.get(second - d) ?? f.frames.get(second + d);
      }
    }
    if (c) {
      g.drawImage(c, px - a, 0, fw, h);
    }
  }
  pump(f, uri, duration);
}
onMounted(draw);
watch(() => [props.sdk.tick.value, props.scale, props.left, props.width], queue);
onBeforeUnmount(() => {
  cancelAnimationFrame(request);
  film?.draw.delete(queue);
});
</script>
<template><canvas ref="canvas" class="film" aria-hidden="true" /></template>
