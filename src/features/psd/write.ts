/** Saves the open page as a Photoshop file with its layers. */
import type { AdjustmentLayer, Layer, LayerTextData, PixelData, Psd } from 'ag-psd';
import type { Mixframe } from '../../editor/sdk';
import type { Block, Color, DesignBlockId, SceneState } from '../../scene/document/types';
import { pen, sheet } from '../painting/area';
import { adjustmentsOf, BLENDS, toPsd } from './maps';
import { library } from './read';

type Id = DesignBlockId;
const MASK = 'modifier/mask/imageFileURI';

export async function writePsdOf(
  sdk: Mixframe,
  note: (done: number) => void = () => {},
): Promise<{ blob: Blob; lost: string[] }> {
  const { writePsdUint8Array } = await library();
  const { engine } = sdk;
  const { block: B, scene, runtime, store } = engine;
  const ev = runtime.evaluator;
  const page = scene.getCurrentPage()!;
  const [width, height] = [Math.round(B.getWidth(page)), Math.round(B.getHeight(page))];
  const lost = new Set<string>();
  const { state } = store;
  let done = 0;
  const total = Object.values(state.blocks).filter((b) => /^(graphic|text)$/.test(b.type)).length + 1;

  const draw = async (snapshot: SceneState): Promise<PixelData> => {
    const blob = await B.export(page, {
      mimeType: 'image/png',
      targetWidth: width,
      targetHeight: height,
      bare: true,
      snapshot,
    });
    const g = pen(sheet(width, height));
    g.drawImage(await createImageBitmap(blob, { premultiplyAlpha: 'none' }), 0, 0);
    note(++done / total);
    return g.getImageData(0, 0, width, height);
  };
  /** The painted mask Photoshop can have as a mask, when it is the only one. */
  const maskOf = (id: Id): Id | null => {
    const masks = ev.block(id).modifiers.filter((m) => ev.block(m).type === 'modifier/mask');
    const [m] = masks;
    return masks.length === 1 && B.getString(m!, MASK) && !B.getFloat(m!, 'modifier/mask/feather')
      ? m!
      : null;
  };
  /** The document with one layer on its page, plain: what blends, fades and masks it is said, not drawn. */
  const alone = (id: Id): SceneState => {
    const blocks: Record<number, Block> = { ...state.blocks };
    const put = (at: Id, change: Partial<Block>, props: Block['props'] = {}): void => {
      const b = blocks[at]!;
      blocks[at] = { ...b, ...change, props: { ...b.props, ...props } };
    };
    const plain = { visible: true, opacity: 1, 'blend/mode': 'Normal' } as Block['props'];
    const own = maskOf(id);
    put(id, { modifiers: blocks[id]!.modifiers.filter((m) => m !== own) }, plain);
    for (let child = id, at = B.getParent(id); at !== null; child = at, at = B.getParent(at)) {
      const type = blocks[at]!.type;
      if (type === 'page') {
        put(at, { children: [child] });
        const { fill } = blocks[at]!;
        if (fill !== null) {
          put(fill, {}, { 'fill/color/value': { r: 0, g: 0, b: 0, a: 0 } });
        }
        break;
      }
      put(at, { children: [child], modifiers: [], effects: [], blur: null }, plain);
    }
    return { ...state, blocks };
  };

  const mask = async (id: Id): Promise<Pick<Layer, 'mask'>> => {
    const m = maskOf(id);
    if (m === null) {
      return {};
    }
    const image = await sdk.brush.pixels(B.getString(m, MASK));
    const box = ev.size(id, 0);
    const [a, b, c, d, e, f] = ev.worldMatrix(id, 0);
    const shown = sheet(width, height);
    const s = pen(shown);
    s.setTransform(a, b, c, d, e, f);
    s.drawImage(image, 0, 0, box.width, box.height);
    const g = pen(sheet(width, height));
    const inverted = B.getBool(m, 'modifier/mask/inverted');
    g.fillStyle = '#000';
    g.fillRect(0, 0, width, height);
    const alpha = s.getImageData(0, 0, width, height);
    for (let i = 0; i < alpha.data.length; i += 4) {
      const v = inverted ? 255 - alpha.data[i + 3]! : alpha.data[i + 3]!;
      alpha.data[i] = alpha.data[i + 1] = alpha.data[i + 2] = v;
      alpha.data[i + 3] = 255;
    }
    return {
      mask: {
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        defaultColor: inverted ? 255 : 0,
        disabled: !B.getBool(m, 'modifier/mask/enabled'),
        imageData: alpha,
      },
    };
  };
  const text = (id: Id): LayerTextData | undefined => {
    const m = ev.worldMatrix(id, 0);
    const words = B.getString(id, 'text/text');
    const face = B.getTypeface(id);
    const weight = B.getTextFontWeights(id)[0] ?? 'normal';
    const suffix = {
      normal: 'Regular',
      medium: 'Medium',
      semiBold: 'SemiBold',
      bold: 'Bold',
      extraBold: 'ExtraBold',
    }[weight];
    const family = (face?.name ?? 'Inter').split(',')[0]!.replace(/["']/g, '');
    const size = B.getTextFontSizes(id)[0]!;
    const { width: w, height: h } = ev.size(id, 0);
    const fill = B.getFill(id);
    const color =
      fill !== null && B.getType(fill).endsWith('/color')
        ? (B.getColor(fill, 'fill/color/value') as Color)
        : { r: 0, g: 0, b: 0, a: 1 };
    if (B.getTypefaces(id).length > 1 || B.getTextFontSizes(id).length > 1) {
      return undefined;
    }
    return {
      text: words,
      transform: [...m],
      shapeType: 'box',
      boxBounds: [0, 0, w, h * 1.05],
      style: {
        font: { name: `${family.replace(/ /g, '')}-${suffix ?? 'Regular'}` },
        fontSize: size,
        fillColor: toPsd(color),
        tracking: Math.round(B.getFloat(id, 'text/letterSpacing') * 1000),
        autoLeading: false,
        leading: size * B.getFloat(id, 'text/lineHeight'),
      },
      paragraphStyle: {
        justification: { Right: 'right', Center: 'center' }[
          B.getEnum(id, 'text/horizontalAlignment')
        ] as 'right',
      },
    };
  };
  const adjustments = (id: Id): AdjustmentLayer[] => {
    if (B.hasMetadata(id, 'psd')) {
      // One that came from Photoshop goes back as it was, unless something was changed here.
      const { lut, adjustment } = JSON.parse(B.getMetadata(id, 'psd')) as {
        lut: string;
        adjustment: AdjustmentLayer;
      };
      const [only, ...more] = B.getEffects(id);
      if (only !== undefined && !more.length && ev.raw(only, 'effect/color/lut/fileURI') === lut) {
        return [adjustment];
      }
    }
    const all = B.getEffects(id).filter((e) => B.getBool(e, 'effect/enabled'));
    return all.flatMap((e) => {
      const type = ev.block(e).type.slice(7);
      const lead = `effect/${type}/`;
      const values = Object.fromEntries(
        B.findAllProperties(e)
          .filter((k) => k.startsWith(lead))
          .map((k) => [k.slice(lead.length), ev.raw(e, k)]),
      );
      const made = adjustmentsOf({ type, values });
      if (!made) {
        lost.add(`the adjustment layer “${sdk.utils.generateBlockName(id)}”`);
      }
      return made ?? [];
    });
  };

  const layer = async (id: Id): Promise<Layer[]> => {
    const type = ev.block(id).type;
    const link = B.hasMetadata(id, 'link') ? Number(B.getMetadata(id, 'link')) : 0;
    const base: Layer = {
      name: sdk.utils.generateBlockName(id),
      hidden: !B.isVisible(id),
      opacity: B.getFloat(id, 'opacity'),
      ...(link ? { linkGroup: link } : {}),
      ...(B.isTransformLocked(id) ? { protected: { position: true } } : {}),
    };
    if (type === 'adjustment') {
      const cut = await mask(id);
      return adjustments(id).map((adjustment) => ({ ...base, ...cut, adjustment }));
    }
    const blendMode = BLENDS.find(([, ours]) => ours === B.getBlendMode(id))?.[0] ?? 'normal';
    const b = ev.block(id);
    // What a group does to all of it at once has no counterpart, so such a group becomes one layer.
    const flat = b.effects.length > 0 || b.blur !== null || (b.modifiers.length > 0 && maskOf(id) === null);
    if (type === 'group' && !flat) {
      const children = (await each(B.getChildren(id))).flat();
      return [{ ...base, ...(await mask(id)), blendMode, opened: true, children }];
    }
    const imageData = await draw(alone(id));
    const words = type === 'text' ? text(id) : undefined;
    return [
      {
        ...base,
        ...(await mask(id)),
        blendMode,
        left: 0,
        top: 0,
        imageData,
        ...(words ? { text: words } : {}),
      },
    ];
  };
  const each = async (ids: readonly Id[]): Promise<Layer[][]> => {
    const out: Layer[][] = [];
    for (const id of ids) {
      out.push(await layer(id));
    }
    return out;
  };
  const children = (await each(B.getChildren(page))).flat();
  const paper = B.getFill(page);
  const c = paper === null ? null : (B.getColor(paper, 'fill/color/value') as Color);
  if (c && c.a > 0 && B.isFillEnabled(page)) {
    const g = pen(sheet(width, height));
    g.fillStyle = `rgba(${Object.values(toPsd(c)).join()},${c.a})`;
    g.fillRect(0, 0, width, height);
    children.unshift({ name: 'Background', left: 0, top: 0, imageData: g.getImageData(0, 0, width, height) });
  }
  const psd: Psd = { width, height, children, imageData: await draw(state) };
  const bytes = writePsdUint8Array(psd, {
    trimImageData: true,
    noBackground: true,
    psb: Math.max(width, height) > 30000,
  });
  return {
    blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/vnd.adobe.photoshop' }),
    lost: [...lost],
  };
}
