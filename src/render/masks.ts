/** Masks to pixels: every curve drawn soft into one texture, then used to cut the clip. */
import type { Filter } from 'pixi.js';
import {
  AlphaFilter,
  BlurFilter,
  Container,
  defaultFilterVert,
  GlProgram,
  Graphics,
  GraphicsPath,
  Matrix as PixiMatrix,
  type Renderer,
  Rectangle,
  RenderTexture,
  Sprite,
  type Texture,
} from 'pixi.js';
import { type Evaluator, invert, type Matrix } from '../scene/document/evaluator';
import { maskMatrix, masksOf, pathData, pointsOf, shapeOf } from '../scene/masks/mask';
import { at, PlacedFilter } from './placed-filter';
import type { DesignBlockId } from '../scene/document/types';
import { buildPath, outlineOf } from './shapes';

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform sampler2D uMask;
uniform vec4 uInputSize;
uniform vec4 uPlace;
uniform vec4 uX;
uniform vec4 uY;
void main() {
  vec3 p = vec3(vTextureCoord * uInputSize.xy + uPlace.xy, 1.0);
  vec2 q = vec2(dot(uX.xyz, p), dot(uY.xyz, p));
  // Beyond the texture its edge carries on, so an inverted mask stays solid outside the clip's box.
  finalColor = texture(uTexture, vTextureCoord) * texture(uMask, clamp(q, 0.0, 1.0)).a;
}`;
const matrix = new PixiMatrix();
/** Where only one of two is: a blend Pixi has no name for. */
const XOR = 'nle-xor';
export class MaskSheet {
  private readonly scene = new Container();
  private readonly holder = new Container();
  private parts: {
    root: Container;
    g: Graphics;
    rim: Graphics;
    pic: Sprite;
    blur: BlurFilter;
    whole: AlphaFilter;
    key: string;
  }[] = [];

  private texture: RenderTexture | null = null;
  private size = { w: 1, h: 1, scale: 1 };
  private stale = true;
  private key = '';
  filter: Filter | null = null;
  constructor() {
    this.scene.addChild(this.holder);
  }

  /** Work out this frame's masks. False when there is nothing to cut. */
  update(
    ev: Evaluator,
    id: DesignBlockId,
    t: number,
    width: number,
    height: number,
    screen: Matrix,
    zoom: number,
    picture: (uri: string) => Texture | null = () => null,
  ): boolean {
    const painted = (m: DesignBlockId): string => ev.raw<string>(m, 'modifier/mask/imageFileURI') ?? '';
    const masks = masksOf(ev, id).filter(
      (m) =>
        ev.raw<boolean>(m, 'modifier/mask/enabled') && (painted(m) !== '' || pointsOf(ev, m, t).length > 2),
    );
    if (!masks.length || width < 1 || height < 1) {
      return false;
    }
    const n = (m: DesignBlockId, k: string): number => ev.num(m, `modifier/mask/${k}`, t);
    const feathers = masks.map((m) => Math.max(0, n(m, 'feather')));
    // Soft masks don't need every pixel; sharp ones do.
    const scale = Math.min(
      2048 / width,
      2048 / height,
      Math.max(0.02, zoom) * Math.min(1, Math.max(0.12, 40 / Math.max(1, Math.min(...feathers) * zoom))),
    );
    const w = Math.max(2, Math.ceil(width * scale));
    const h = Math.max(2, Math.ceil(height * scale));
    if (w !== this.size.w || h !== this.size.h) {
      this.texture?.destroy(true);
      this.texture = null;
      this.size = { w, h, scale };
      this.stale = true;
    }
    this.holder.scale.set(w / width, h / height);
    while (this.parts.length > masks.length) {
      this.parts.pop()!.root.destroy({ children: true });
    }
    while (this.parts.length < masks.length) {
      const root = new Container();
      const g = new Graphics();
      const rim = new Graphics();
      const blur = new BlurFilter({ quality: 5 });
      const whole = new AlphaFilter({ alpha: 1 });
      const pic = new Sprite();
      pic.visible = false;
      root.addChild(g, rim, pic);
      this.holder.addChild(root);
      this.parts.push({ root, g, rim, pic, blur, whole, key: '' });
    }
    const first = ev.raw<string>(masks[0]!, 'modifier/mask/mode');
    const base = first === 'Subtract' || first === 'Intersect' || first === 'Darken';
    let all = `${w}x${h}`;
    masks.forEach((m, i) => {
      const p = this.parts[i]!;
      const given = shapeOf(ev, m, t);
      const shaped = given === null ? null : outlineOf(ev, given, t, width, height);
      const points = pointsOf(ev, m, t);
      const mode = ev.raw<string>(m, 'modifier/mask/mode');
      const place = maskMatrix(ev, m, t, width, height, points);
      const feather = feathers[i]!;
      const opacity = Math.min(1, Math.max(0, n(m, 'opacity')));
      const grow = n(m, 'expansion');
      // Keeping only what is inside is the same as erasing everything outside.
      const outside = ev.raw<boolean>(m, 'modifier/mask/inverted') !== (mode === 'Intersect');
      const uri = painted(m);
      const image = uri ? picture(uri) : null;
      const key = JSON.stringify([
        uri && [image?.source.uid, image?.label],
        points,
        shaped?.key,
        place,
        feather,
        grow,
        opacity,
        mode,
        outside,
        width,
        height,
        i === 0 && base,
      ]);
      all += key;
      if (key === p.key) {
        return;
      }
      p.key = key;
      const pad = feather * 4 + Math.max(width, height);
      const path = (shaped ? buildPath(shaped) : new GraphicsPath(pathData(points, width, height))).transform(
        matrix.set(...place) as never,
      );
      p.g.clear();
      p.pic.visible = image !== null;
      if (image) {
        p.pic.texture = image;
        p.pic.setFromMatrix(matrix.set(...place) as never);
        p.pic.scale.set((p.pic.scale.x * width) / image.width, (p.pic.scale.y * height) / image.height);
        p.pic.blendMode = outside ? 'erase' : 'normal';
        if (outside) {
          p.g.rect(-pad, -pad, width + pad * 2, height + pad * 2).fill(0xffffff);
        }
      } else if (uri) {
        // Until it has loaded nothing is hidden.
        p.g.rect(-pad, -pad, width + pad * 2, height + pad * 2).fill(0xffffff);
      } else if (outside) {
        p.g
          .rect(-pad, -pad, width + pad * 2, height + pad * 2)
          .fill(0xffffff)
          .path(path)
          .cut();
      } else {
        p.g.path(path).fill(0xffffff);
      }
      // A wide line along the outline makes the shape larger, or eats into it.
      p.rim.clear();
      if (Math.abs(grow) > 0.01 && !uri) {
        p.rim.path(path).stroke({ width: Math.abs(grow) * 2, color: 0xffffff, join: 'round', cap: 'round' });
        p.rim.blendMode = grow > 0 !== outside ? 'normal' : 'erase';
      }
      p.root.alpha = opacity;
      const blend =
        mode === 'Lighten'
          ? 'max'
          : mode === 'Darken'
            ? 'min'
            : mode === 'Difference'
              ? (XOR as never)
              : mode === 'Add'
                ? 'normal'
                : 'erase';
      const apart = Math.abs(grow) > 0.01 || uri !== '' || ['Lighten', 'Darken', 'Difference'].includes(mode);
      if (feather * scale > 0.3) {
        p.blur.strength = (feather * scale) / 2;
        p.blur.blendMode = blend;
        p.root.blendMode = 'normal';
        p.root.filters = [p.blur];
      } else if (apart) {
        p.whole.blendMode = blend;
        p.root.blendMode = 'normal';
        p.root.filters = [p.whole];
      } else {
        p.root.filters = [];
        p.root.blendMode = blend;
      }
      // The darker of two needs to know where this one is not, too.
      p.root.filterArea = mode === 'Darken' ? new Rectangle(0, 0, width, height) : (undefined as never);
      if (mode === 'Darken') {
        p.g.rect(-pad, -pad, 0.01, 0.01).fill({ color: 0xffffff, alpha: 0 });
      }
    });
    if (base) {
      if (!this.backdrop) {
        this.backdrop = new Graphics();
        this.holder.addChildAt(this.backdrop, 0);
      }
      this.backdrop
        .clear()
        .rect(-1, -1, width + 2, height + 2)
        .fill(0xffffff);
    } else {
      this.backdrop?.destroy();
      this.backdrop = null;
    }
    if (all !== this.key) {
      this.key = all;
      this.stale = true;
    }
    this.place = invert(screen);
    this.box = { width, height };
    if (!this.filter) {
      this.filter = new PlacedFilter({
        glProgram: GlProgram.from({ vertex: defaultFilterVert, fragment: FRAGMENT, name: 'mask' }),
        resources: {
          at: at(),
          place: {
            uX: { value: new Float32Array(4), type: 'vec4<f32>' },
            uY: { value: new Float32Array(4), type: 'vec4<f32>' },
          },
          uMask: this.sheet().source,
          uMaskSampler: this.sheet().source.style,
        },
      });
    }
    const r = this.filter.resources as { place: { uniforms: Record<string, Float32Array> }; uMask: unknown };
    const [a, b, c, d, e, f] = this.place;
    r.place.uniforms.uX = new Float32Array([a / width, c / width, e / width, 0]);
    r.place.uniforms.uY = new Float32Array([b / height, d / height, f / height, 0]);
    if (r.uMask !== this.sheet().source) {
      r.uMask = this.sheet().source;
    }
    return true;
  }

  private backdrop: Graphics | null = null;
  private place: Matrix = [1, 0, 0, 1, 0, 0];
  private box = { width: 1, height: 1 };
  private sheet(): RenderTexture {
    return (this.texture ??= RenderTexture.create({
      width: this.size.w,
      height: this.size.h,
      antialias: true,
    }));
  }

  prepare(renderer: Renderer): void {
    if (!this.stale) {
      return;
    }
    const gl = renderer as unknown as {
      gl?: WebGL2RenderingContext;
      state?: { blendModesMap?: Record<string, number[]> };
    };
    if (gl.gl && gl.state?.blendModesMap && !gl.state.blendModesMap[XOR]) {
      gl.state.blendModesMap[XOR] = [
        gl.gl.ONE_MINUS_DST_ALPHA,
        gl.gl.ONE_MINUS_SRC_ALPHA,
        gl.gl.ONE_MINUS_DST_ALPHA,
        gl.gl.ONE_MINUS_SRC_ALPHA,
      ];
    }
    this.stale = false;
    renderer.render({ container: this.scene, target: this.sheet(), clear: true, clearColor: [0, 0, 0, 0] });
  }

  destroy(): void {
    this.filter?.destroy();
    this.texture?.destroy(true);
    for (const p of this.parts) {
      p.blur.destroy();
    }
    this.scene.destroy({ children: true });
  }
}
