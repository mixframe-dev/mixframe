/** Text drawn into a picture first, and that picture then bent like rubber: arcs, flags, waves. */
import { Container, Mesh, MeshGeometry, type Renderer, RenderTexture, Texture } from 'pixi.js';

export const WARPS = [
  'None',
  'Arc',
  'ArcLower',
  'ArcUpper',
  'Arch',
  'Bulge',
  'ShellLower',
  'ShellUpper',
  'Flag',
  'Wave',
  'Fish',
  'Rise',
  'Fisheye',
  'Inflate',
  'Squeeze',
  'Twist',
] as const;
export interface Warp {
  style: string;
  /** -1 to 1. */
  bend: number;
  across: number;
  along: number;
}
/** Where a point goes. `u` and `v` run from -1 to 1 across the text, `w` and `h` are half its size. */
export function warped(
  { style, bend: b, across, along }: Warp,
  u: number,
  v: number,
  w: number,
  h: number,
): [number, number] {
  let x = u * w;
  let y = v * h;
  const hill = 1 - u * u;
  const low = (v + 1) / 2;
  const high = (1 - v) / 2;
  const r = Math.min(1, Math.hypot(u, v) / Math.SQRT2);
  switch (style) {
    case 'Arc': {
      const a = b * Math.PI;
      if (Math.abs(a) > 1e-3) {
        const R = (2 * w) / a;
        const t = (u * a) / 2;
        const q = R - y;
        x = q * Math.sin(t);
        y = R - q * Math.cos(t) - (R - R * Math.cos(a / 2)) / 2;
      }
      break;
    }
    case 'ArcLower':
      y += low * b * h * hill * 1.4;
      break;
    case 'ArcUpper':
      y -= high * b * h * hill * 1.4;
      break;
    case 'Arch':
      y -= b * h * (hill - 0.5) * 1.6;
      break;
    case 'Bulge':
      y += v * b * h * hill * 1.2;
      break;
    case 'ShellLower':
      x *= 1 + b * 0.5 * low;
      y += low * b * h * hill;
      break;
    case 'ShellUpper':
      x *= 1 + b * 0.5 * high;
      y -= high * b * h * hill;
      break;
    case 'Flag':
      y -= b * h * Math.sin(Math.PI * u) * 0.9;
      break;
    case 'Wave':
      y += (1 - v * v) * b * h * Math.sin(Math.PI * u) * 0.8;
      break;
    case 'Fish':
      y *= 1 + b * 0.75 * Math.sin(-Math.PI * (u * 0.85 - 0.1));
      break;
    case 'Rise':
      y -= b * h * Math.sin((Math.PI / 2) * u) * 0.9;
      break;
    case 'Fisheye': {
      const k = 1 + b * 0.6 * (1 - r * r);
      x *= k;
      y *= k;
      break;
    }
    case 'Inflate':
      x *= 1 + b * 0.18 * (1 - v * v);
      y *= 1 + b * 0.8 * hill;
      break;
    case 'Squeeze':
      x *= 1 - b * 0.35 * (1 - v * v);
      y *= 1 + b * 0.4 * hill;
      break;
    case 'Twist': {
      const a = b * Math.PI * 0.5 * (1 - r) ** 1.5;
      const c = Math.cos(a);
      const s = Math.sin(a);
      [x, y] = [x * c - y * s, x * s + y * c];
      break;
    }
  }
  return [x * (1 + along * v), y * (1 + across * u)];
}
const NX = 64;
const NY = 16;
export class Bent {
  /** What gets bent goes in here. */
  readonly holder = new Container();
  private readonly scene = new Container();
  readonly mesh: Mesh;
  private readonly geometry: MeshGeometry;
  private texture: RenderTexture | null = null;
  private scale = 1;
  private box = { x: 0, y: 0, w: 1, h: 1 };
  private key = '';
  constructor() {
    const uvs = new Float32Array((NX + 1) * (NY + 1) * 2);
    const indices = new Uint32Array(NX * NY * 6);
    for (let j = 0, k = 0; j <= NY; j++) {
      for (let i = 0; i <= NX; i++) {
        uvs[k++] = i / NX;
        uvs[k++] = j / NY;
      }
    }
    for (let j = 0, k = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const a = j * (NX + 1) + i;
        const b = a + 1;
        const c = a + NX + 1;
        for (const v of [a, b, c, b, c + 1, c]) {
          indices[k++] = v;
        }
      }
    }
    this.geometry = new MeshGeometry({ positions: new Float32Array(uvs.length), uvs, indices });
    this.mesh = new Mesh({ geometry: this.geometry, texture: Texture.EMPTY });
    this.scene.addChild(this.holder);
  }

  /** `pad` is room for strokes, shadows and letters on the move. */
  set(warp: Warp, width: number, height: number, pad: number, resolution: number): void {
    const w = width + pad * 2;
    const h = height + pad * 2;
    const scale = Math.min(resolution, 4096 / w, 4096 / h);
    const key = JSON.stringify([warp, w, h]);
    if (
      !this.texture ||
      Math.abs(w - this.box.w) > 0.01 ||
      Math.abs(h - this.box.h) > 0.01 ||
      scale !== this.scale
    ) {
      this.texture?.destroy(true);
      this.texture = RenderTexture.create({
        width: Math.max(1, Math.ceil(w * scale)),
        height: Math.max(1, Math.ceil(h * scale)),
        antialias: true,
      });
      this.mesh.texture = this.texture;
    }
    this.scale = scale;
    this.box = { x: pad, y: pad, w, h };
    this.holder.position.set(pad * scale, pad * scale);
    this.holder.scale.set(scale);
    if (key === this.key) {
      return;
    }
    this.key = key;
    const p = this.geometry.positions;
    for (let j = 0, k = 0; j <= NY; j++) {
      for (let i = 0; i <= NX; i++) {
        const x = (i / NX) * w - pad;
        const y = (j / NY) * h - pad;
        const [X, Y] = warped(warp, (x / width) * 2 - 1, (y / height) * 2 - 1, width / 2, height / 2);
        p[k++] = X + width / 2;
        p[k++] = Y + height / 2;
      }
    }
    this.geometry.positions = p;
    this.geometry.getBuffer('aPosition').update();
  }

  prepare(renderer: Renderer): void {
    if (this.texture && this.holder.children.length) {
      renderer.render({ container: this.scene, target: this.texture, clear: true, clearColor: [0, 0, 0, 0] });
    }
  }

  destroy(): void {
    this.holder.removeChildren();
    this.mesh.destroy();
    this.geometry.destroy();
    this.texture?.destroy(true);
    this.scene.destroy({ children: true });
  }
}
