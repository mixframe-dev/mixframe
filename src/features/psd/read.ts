/** Opens a Photoshop file: its layers, groups, masks, texts and adjustments become ours. */
import type { Layer, LayerMaskData, PixelData, Psd, VectorContent } from 'ag-psd';
import { EngineError } from '../../core/errors';
import type { Mixframe } from '../../editor/sdk';
import type { DesignBlockId } from '../../scene/document/types';
import { FACES } from '../designs/faces';
import { overLayer, pen, sheet } from '../painting/area';
import { changeOf, cube } from './looks';
import { BLENDS, type Blend, colorOf, effectOf } from './maps';
import { pour, simple, vectorArea } from './shapes';

type Id = DesignBlockId;
export const library = async (): Promise<typeof import('ag-psd')> => {
  const m = await import('ag-psd');
  // Some bundlers put everything of it under `default`.
  return 'readPsd' in m ? m : (m as { default: typeof import('ag-psd') }).default;
};

export function canvasOf({ data, width, height }: PixelData): OffscreenCanvas {
  const out = sheet(width, height);
  const image = new ImageData(width, height);
  if (data instanceof Uint16Array) {
    data.forEach((v, i) => (image.data[i] = v / 257));
  } else if (data instanceof Float32Array) {
    // Light, not the numbers of a screen; only what is seen through is plain.
    data.forEach((v, i) => {
      const x = Math.min(1, Math.max(0, v));
      image.data[i] = 255 * (i % 4 === 3 ? x : x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
    });
  } else {
    image.data.set(data);
  }
  pen(out).putImageData(image, 0, 0);
  return out;
}

/** A mask as a page of its own: opaque where the layer shows. */
function maskPage(
  mask: LayerMaskData,
  width: number,
  height: number,
  left: number,
  top: number,
): OffscreenCanvas {
  const out = sheet(width, height);
  const g = pen(out);
  const shift = mask.positionRelativeToLayer ? [left, top] : [0, 0];
  const image = mask.imageData;
  if (mask.defaultColor) {
    g.fillRect(0, 0, width, height);
  }
  if (image && image.width && image.height) {
    const gray = pen(canvasOf(image)).getImageData(0, 0, image.width, image.height);
    for (let i = 0; i < gray.data.length; i += 4) {
      gray.data[i + 3] = gray.data[i]!;
      gray.data[i] = gray.data[i + 1] = gray.data[i + 2] = 255;
    }
    const part = sheet(image.width, image.height);
    pen(part).putImageData(gray, 0, 0);
    const [x, y] = [(mask.left ?? 0) + shift[0]!, (mask.top ?? 0) + shift[1]!];
    g.clearRect(x, y, image.width, image.height);
    g.drawImage(part, x, y);
  }
  const density = mask.userMaskDensity ?? 1;
  if (density < 1) {
    // A thin mask lets something through everywhere.
    g.globalCompositeOperation = 'destination-over';
    g.globalAlpha = 1 - density;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, width, height);
  }
  return out;
}

/** Fills a page with a Photoshop file: the one given, or one in a new document. Says what could not be brought along. */
export async function readPsdInto(
  sdk: Mixframe,
  file: Blob,
  name: string,
  into?: DesignBlockId,
): Promise<string[]> {
  const { readPsd } = await library();
  let psd: Psd;
  try {
    psd = readPsd(await file.arrayBuffer(), {
      useImageData: true,
      skipThumbnail: true,
      skipLinkedFilesData: true,
      imageResourcesWhitelist: [],
    });
  } catch (e) {
    throw new EngineError(`This Photoshop file could not be read: ${(e as Error).message}`);
  }
  const { engine, brush, edits } = sdk;
  const { block: B, scene } = engine;
  const { width, height } = psd;
  if (into === undefined) {
    await sdk.createDesignScene({ width, height });
    B.setName(scene.get()!, name);
  } else {
    B.setSize(into, width, height);
  }
  const page = into ?? scene.getCurrentPage()!;
  B.setFillSolidColor(page, 1, 1, 1, 0);
  const lost = new Set<string>();

  if (psd.colorMode === 1) {
    // Gray pictures have one channel to correct; what the file says about others is left over.
    const only = (ls: Layer[]): void =>
      ls.forEach((l) => {
        if (l.adjustment && 'channels' in l.adjustment && l.adjustment.channels) {
          l.adjustment.channels = l.adjustment.channels.slice(0, 1) as never;
        }
        only(l.children ?? []);
      });
    only(psd.children ?? []);
  }

  const picture = async (canvas: OffscreenCanvas): Promise<Id> => {
    const id = B.create('graphic', true);
    B.setShape(id, B.createShape('rect', true));
    const fill = B.createFill('image', true);
    B.setString(fill, 'fill/image/imageFileURI', await brush.keep(canvas, false));
    B.setFill(id, fill);
    B.setSize(id, canvas.width, canvas.height);
    return id;
  };

  const faces = Object.values(FACES).filter((f) => f.fonts.length);
  /** A text in a typeface that is here stays a text. Any other keeps its looks, as a picture. */
  const text = (l: Layer): Id | null => {
    const t = l.text;
    const [a = 1, b = 0, , , x = 0, y = 0] = t?.transform ?? [];
    const style = { ...t?.style, ...t?.styleRuns?.[0]?.style };
    const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const font = plain(style.font?.name ?? '');
    const face = faces
      .filter((f) => font.startsWith(plain(f.name)))
      .sort((p, q) => q.name.length - p.name.length)[0];
    const mixed = new Set(
      (t?.styleRuns ?? []).map((r) =>
        JSON.stringify([r.style.font?.name, r.style.fontSize, r.style.fillColor]),
      ),
    );
    if (
      !t ||
      !face ||
      mixed.size > 1 ||
      (t.warp?.style ?? 'none') !== 'none' ||
      t.orientation === 'vertical'
    ) {
      return null;
    }
    const scale = Math.hypot(a, b);
    const size = (style.fontSize ?? 12) * scale;
    const id = B.create('text', true);
    B.replaceText(id, t.text.replace(/\r\n?|\u0003/g, '\n'));
    B.setTypeface(id, JSON.parse(JSON.stringify(face)));
    const heavy = /extrabold|800/.test(font)
      ? 'extraBold'
      : /semibold|600/.test(font)
        ? 'semiBold'
        : /bold|700/.test(font) || style.fauxBold
          ? 'bold'
          : /medium|500/.test(font)
            ? 'medium'
            : 'normal';
    const weights = face.fonts.map((f) => f.weight);
    B.setTextFontWeight(id, weights.includes(heavy) ? heavy : weights[0]!);
    if (/italic|oblique/.test(font) && face.fonts.some((f) => f.style === 'italic')) {
      B.setTextFontStyle(id, 'italic');
    }
    B.setTextFontSize(id, size);
    B.setFloat(id, 'text/letterSpacing', (style.tracking ?? 0) / 1000);
    B.setFloat(
      id,
      'text/lineHeight',
      style.autoLeading === false && style.leading ? style.leading / (style.fontSize ?? 12) : 1.2,
    );
    const { r, g, b: blue } = colorOf(style.fillColor);
    B.setFillSolidColor(id, r, g, blue, 1);
    const side = t.paragraphStyle?.justification ?? t.paragraphStyleRuns?.[0]?.style.justification ?? 'left';
    const align = side.includes('right') ? 'Right' : side.includes('center') ? 'Center' : 'Left';
    B.setEnum(id, 'text/horizontalAlignment', align);
    B.setHeightMode(id, 'Auto');
    const box = t.shapeType === 'box' && t.boxBounds;
    if (box) {
      B.setWidthMode(id, 'Absolute');
      B.setWidth(id, (box[2]! - box[0]!) * scale);
      B.setPosition(id, x + box[0]! * scale, y + box[1]! * scale);
    } else {
      B.setWidthMode(id, 'Auto');
      B.setPosition(id, x, y);
    }
    B.setRotation(id, Math.atan2(b, a));
    return id;
  };
  /** Point text hangs on its first baseline, which is only known once it has been measured. */
  const settle = (id: Id, l: Layer): void => {
    if (l.text?.shapeType === 'box' && l.text.boxBounds) {
      return;
    }
    const w = B.getFrameWidth(id);
    const h = B.getFrameHeight(id);
    const middle = [((l.left ?? 0) + (l.right ?? 0)) / 2, ((l.top ?? 0) + (l.bottom ?? 0)) / 2];
    if ((l.right ?? 0) > (l.left ?? 0)) {
      B.setPosition(id, middle[0]! - w / 2, middle[1]! - h / 2);
    }
  };

  const effects = (id: Id, l: Layer): void => {
    const fx = l.effects;
    if (!fx || fx.disabled) {
      return;
    }
    const shadow = fx.dropShadow?.find((s) => s.enabled);
    if (shadow && B.supportsDropShadow(id)) {
      const angle = ((shadow.angle ?? 120) * Math.PI) / 180;
      const far = shadow.distance?.value ?? 0;
      const soft = shadow.size?.value ?? 0;
      B.setDropShadowEnabled(id, true);
      B.setColor(id, 'dropShadow/color', colorOf(shadow.color, shadow.opacity ?? 0.75));
      B.setFloat(id, 'dropShadow/offset/x', -Math.cos(angle) * far);
      B.setFloat(id, 'dropShadow/offset/y', Math.sin(angle) * far);
      B.setFloat(id, 'dropShadow/blurRadius/x', soft);
      B.setFloat(id, 'dropShadow/blurRadius/y', soft);
    }
    const line = fx.stroke?.find((s) => s.enabled);
    // A stroke here follows the layer's box, so only for texts is it the same.
    if (line && line.fillType === 'color' && B.getType(id).endsWith('/text')) {
      B.setStrokeEnabled(id, true);
      B.setStrokeColor(id, colorOf(line.color, line.opacity ?? 1));
      B.setStrokeWidth(id, line.size?.value ?? 1);
    } else if (line) {
      lost.add('strokes');
    }
    const more = [
      ['inner shadows', fx.innerShadow?.some((s) => s.enabled)],
      ['glows', fx.outerGlow?.enabled || fx.innerGlow?.enabled],
      ['bevels', fx.bevel?.enabled],
      ['pattern overlays', fx.patternOverlay?.enabled],
      ['satin', fx.satin?.enabled],
    ] as const;
    more.forEach(([what, is]) => is && lost.add(what));
  };

  /** A shape in one color stays a shape. */
  const drawn = (l: Layer, plain: ReturnType<typeof simple>): Id => {
    const id = B.create('graphic', true);
    const shape = B.createShape(plain ? 'vector_path' : 'rect', true);
    const [x, y, w, h] = plain?.box ?? [0, 0, width, height];
    if (plain) {
      B.setString(shape, 'shape/vector_path/path', plain.d);
      B.setFloat(shape, 'shape/vector_path/width', w);
      B.setFloat(shape, 'shape/vector_path/height', h);
      B.setEnum(shape, 'shape/vector_path/fillRule', 'EvenOdd');
    }
    B.setShape(id, shape);
    B.setFill(id, B.createFill('color', true));
    const { r, g, b } = colorOf((l.vectorFill as { color: Parameters<typeof colorOf>[0] }).color);
    B.setFillSolidColor(id, r, g, b, 1);
    B.setSize(id, w, h);
    B.setPosition(id, x, y);
    const line = l.vectorStroke;
    if (line?.fillEnabled === false) {
      B.setFillEnabled(id, false);
    }
    if (line?.strokeEnabled && line.content?.type === 'color') {
      B.setStrokeEnabled(id, true);
      B.setStrokeColor(id, colorOf(line.content.color, line.opacity ?? 1));
      B.setStrokeWidth(id, line.lineWidth?.value ?? 1);
      const place = { inside: 'Inner', center: 'Center', outside: 'Outer' } as const;
      B.setStrokePosition(id, place[line.lineAlignment ?? 'center']);
    }
    return id;
  };
  /** Colors and gradients laid over a layer, painted into it. */
  const overlaid = (l: Layer, canvas: OffscreenCanvas, left: number, top: number): OffscreenCanvas => {
    const fx = l.effects;
    if (!fx || fx.disabled) {
      return canvas;
    }
    const { width: w, height: h } = canvas;
    const list = [
      ...(fx.gradientOverlay ?? []).map((o) => ({
        o,
        fill: { ...o.gradient, ...o } as unknown as VectorContent,
      })),
      ...(fx.solidFill ?? []).map((o) => ({ o, fill: { type: 'color', color: o.color } as VectorContent })),
    ].filter(({ o, fill }) => o.enabled !== false && fill);
    for (const { o, fill } of list) {
      const cover = sheet(w, h);
      const g = pen(cover);
      const box = [(l.left ?? 0) - left, (l.top ?? 0) - top, 0, 0] as [number, number, number, number];
      box[2] = (l.right ?? 0) - (l.left ?? 0) || w;
      box[3] = (l.bottom ?? 0) - (l.top ?? 0) || h;
      if (!pour(g, fill, box)) {
        continue;
      }
      g.globalCompositeOperation = 'destination-in';
      g.drawImage(canvas, 0, 0);
      const c = pen(canvas);
      const mode = (o.blendMode ?? 'normal').replace(' ', '-').replace(/^linear-dodge$/, 'lighter');
      c.globalCompositeOperation = mode === 'normal' ? 'source-atop' : (mode as GlobalCompositeOperation);
      c.globalAlpha = o.opacity ?? 1;
      c.drawImage(cover, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
    }
    return canvas;
  };
  const overlays = (l: Layer): boolean =>
    !l.effects?.disabled &&
    [...(l.effects?.solidFill ?? []), ...(l.effects?.gradientOverlay ?? [])].some((o) => o.enabled !== false);
  /** The pixels of a layer over the whole page, without its mask. */
  const raster = (l: Layer): OffscreenCanvas | null => {
    const out = sheet(width, height);
    const g = pen(out);
    if (l.vectorFill) {
      const cut = vectorArea(l, width, height);
      const box: [number, number, number, number] = l.vectorMask
        ? (simple(l)?.box ?? [
            l.left ?? 0,
            l.top ?? 0,
            (l.right ?? 0) - (l.left ?? 0) || width,
            (l.bottom ?? 0) - (l.top ?? 0) || height,
          ])
        : [0, 0, width, height];
      if (pour(g, l.vectorFill, box)) {
        if (cut) {
          g.globalCompositeOperation = 'destination-in';
          g.drawImage(cut, 0, 0);
          g.globalCompositeOperation = 'source-over';
        }
        return out;
      }
    }
    if (l.imageData?.width && l.imageData.height) {
      g.drawImage(canvasOf(l.imageData), l.left ?? 0, l.top ?? 0);
      return out;
    }
    return null;
  };
  /** What hides parts of a layer: the mask it was given, and a path unless its shape is made of that. */
  const cutOf = (l: Layer): OffscreenCanvas | null => {
    const given = l.realMask ?? (l.mask?.fromVectorData ? undefined : l.mask);
    const mask = given && !given.disabled ? maskPage(given, width, height, l.left ?? 0, l.top ?? 0) : null;
    const path = l.vectorFill ? null : vectorArea(l, width, height);
    return mask && path ? both(mask, path) : (mask ?? path);
  };
  /** Where a layer covers anything, for the ones clipped to it. */
  const cover = (l: Layer): OffscreenCanvas => {
    let out = l.children ? null : raster(l);
    out ??= sheet(width, height);
    for (const c of l.children ?? []) {
      if (!c.hidden && !c.clipping && !c.adjustment) {
        pen(out).drawImage(cover(c), 0, 0);
      }
    }
    const cut = cutOf(l);
    return cut ? both(out, cut) : out;
  };

  const make = async (l: Layer): Promise<Id | null> => {
    if (l.children) {
      return l.children.length ? B.create('group', true) : null;
    }
    if (l.adjustment) {
      const effect = effectOf(l.adjustment);
      const change = effect ? null : changeOf(l.adjustment);
      if (!effect && !change) {
        lost.add(`“${l.adjustment.type}” adjustments`);
        return null;
      }
      const id = B.create('adjustment', true);
      if (!effect) {
        const uri = URL.createObjectURL(new Blob([cube(change!)], { type: 'text/plain' }));
        B.setString(edits.color(id), 'effect/color/lut/fileURI', uri);
        // To give it back as it was.
        B.setMetadata(id, 'psd', JSON.stringify({ lut: uri, adjustment: l.adjustment }));
        return id;
      }
      let e: Id;
      if (effect.type === 'color') {
        // Attached once the layer is on the page.
        e = edits.color(id);
      } else {
        e = B.createEffect(effect.type, true);
        B.appendEffect(id, e);
      }
      for (const [k, v] of Object.entries(effect.values)) {
        engine.asset.setAny(e, `effect/${effect.type}/${k}`, v);
      }
      return id;
    }
    if (l.vectorFill) {
      const plain = simple(l);
      if (l.vectorFill.type === 'color' && (plain || !l.vectorMask) && !overlays(l)) {
        return drawn(l, plain);
      }
      if (!['color', 'solid'].includes(l.vectorFill.type)) {
        lost.add('pattern and noise fills');
      }
      const canvas = raster(l);
      if (canvas) {
        const id = await picture(overlaid(l, canvas, 0, 0));
        B.setPosition(id, 0, 0);
        return id;
      }
    }
    const words = l.text && !overlays(l) ? text(l) : null;
    if (words !== null) {
      return words;
    }
    if (l.imageData?.width && l.imageData.height) {
      if (l.text) {
        lost.add('texts in typefaces that are not here, which are pictures now');
      }
      const id = await picture(overlaid(l, canvasOf(l.imageData), l.left ?? 0, l.top ?? 0));
      B.setPosition(id, l.left ?? 0, l.top ?? 0);
      return id;
    }
    // Something new to paint on.
    const id = await picture(sheet(width, height));
    B.setPosition(id, 0, 0);
    B.setMetadata(id, 'painting', '1');
    return id;
  };

  /** A group around what is in it. With an adjustment inside it takes the whole page, as that does. */
  const sized = (id: Id, all: boolean): void => {
    const boxes = B.getChildren(id).map((c) => engine.runtime.evaluator.bounds(c, 0));
    const x = all ? 0 : Math.min(...boxes.map((b) => b.x));
    const y = all ? 0 : Math.min(...boxes.map((b) => b.y));
    B.setPosition(id, x, y);
    B.setSize(
      id,
      all ? width : Math.max(1, ...boxes.map((b) => b.x + b.width - x)),
      all ? height : Math.max(1, ...boxes.map((b) => b.y + b.height - y)),
    );
    if (x || y) {
      for (const c of B.getChildren(id)) {
        B.setPosition(c, B.getPositionX(c) - x, B.getPositionY(c) - y);
      }
    }
  };
  const visit = async (
    layers: Layer[],
    parent: Id,
    /** The mask of a group with nothing in it but adjustments, which has no size to put a mask on. */
    around: OffscreenCanvas | null = null,
  ): Promise<void> => {
    /** What the layers clipped to it show through. */
    let base: OffscreenCanvas | null = null;
    for (const [i, l] of layers.entries()) {
      const id = await make(l);
      if (!l.clipping) {
        base = null;
        if (layers[i + 1]?.clipping) {
          base = cover(l);
        }
      }
      if (id === null) {
        continue;
      }
      B.appendChild(parent, id);
      if (l.children) {
        await visit(l.children, id, onlyAdjusts(l) ? cutOf(l) : null);
        sized(id, adjusts(l));
      } else if (B.getType(id).endsWith('/text')) {
        settle(id, l);
      }
      B.setName(id, l.name ?? 'Layer');
      B.setFloat(id, 'opacity', (l.opacity ?? 1) * (l.fillOpacity ?? 1));
      B.setVisible(id, !l.hidden);
      if (l.protected?.all || l.protected?.position) {
        B.setTransformLocked(id, true);
      }
      if (l.linkGroup) {
        B.setMetadata(id, 'link', String(l.linkGroup));
      }
      if (!l.adjustment) {
        const blend = BLENDS.find(([p]) => p === l.blendMode)?.[1] ?? 'Normal';
        B.setBlendMode(id, (blend === 'PassThrough' && !l.children ? 'Normal' : blend) as Blend);
      }
      effects(id, l);
      const real = l.children && onlyAdjusts(l) ? null : cutOf(l);
      const all = [real, l.clipping ? base : null, around].filter((c) => c !== null);
      const shown = all.length ? all.slice(1).reduce(both, copyOf(all[0]!)) : null;
      if (shown && B.supportsModifiers(id)) {
        const mask = await brush.maskOf(id, overLayer(sdk, id, shown, width, height));
        const soft = l.mask?.userMaskFeather;
        if (real && soft) {
          B.setFloat(mask, 'modifier/mask/feather', soft);
        }
      }
    }
  };
  if (psd.children?.length) {
    await visit(psd.children, page);
  } else if (psd.imageData) {
    const id = await picture(canvasOf(psd.imageData));
    B.appendChild(page, id);
    B.setPosition(id, 0, 0);
    B.setName(id, 'Background');
  }
  return [...lost];
}
const adjusts = (l: Layer): boolean => !!l.adjustment || (l.children ?? []).some(adjusts);
const onlyAdjusts = (l: Layer): boolean =>
  (l.children ?? []).every((c) => (c.children ? onlyAdjusts(c) : c.adjustment !== undefined));
function copyOf(c: OffscreenCanvas): OffscreenCanvas {
  const out = sheet(c.width, c.height);
  pen(out).drawImage(c, 0, 0);
  return out;
}
function both(a: OffscreenCanvas, b: OffscreenCanvas): OffscreenCanvas {
  const g = pen(a);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(b, 0, 0);
  g.globalCompositeOperation = 'source-over';
  return a;
}
