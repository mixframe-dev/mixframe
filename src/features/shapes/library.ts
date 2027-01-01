import { addShelf, asset, type Style } from '../../editor/library';
import { svgAddress } from '../../editor/components/svg';
import type { AssetResult } from '../../scene/api/asset';
import type { Mixframe } from '../../editor/sdk';

const SHAPES = (
  [
    ['rect', 'Rectangle', {}, '<rect x="8" y="12" width="32" height="24"/>'],
    ['rounded', 'Rounded', { r: 40 }, '<rect x="8" y="12" width="32" height="24" rx="6"/>'],
    ['ellipse', 'Ellipse', {}, '<circle cx="24" cy="24" r="16"/>'],
    ['polygon', 'Polygon', {}, '<path d="M24 7l16 12-6 20H14L8 19z"/>'],
    ['triangle', 'Triangle', { sides: 3 }, '<path d="M24 8l17 30H7z"/>'],
    ['star', 'Star', {}, '<path d="M24 6l5 12 13 1-10 9 3 13-11-7-11 7 3-13-10-9 13-1z"/>'],
    ['line', 'Line', {}, '<rect x="6" y="22" width="36" height="4"/>'],
    [
      'ring',
      'Ring',
      { ring: true },
      '<path fill-rule="evenodd" d="M24 8a16 16 0 1 0 0 32 16 16 0 0 0 0-32zm0 5a11 11 0 1 1 0 22 11 11 0 0 1 0-22z"/>',
    ],
  ] as [string, string, Record<string, unknown>, string][]
).map(([id, label, extra, art]) =>
  asset(id, label, null, 'shape', extra, {
    shapeType: `//ly.img.ubq/shape/${({ rounded: 'rect', triangle: 'polygon', ring: 'ellipse' } as Style)[id] ?? id}`,
    thumbUri: svgAddress(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="#a4acba">${art}</svg>`,
    ),
  }),
);

async function applyShape(sdk: Mixframe, a: AssetResult): Promise<number | undefined> {
  const { block: B, asset: assets } = sdk.engine;
  const p = (a.payload ?? {}) as { r?: number; sides?: number; ring?: boolean };
  const id = await assets.defaultApplyAsset({ ...a, payload: {} });
  if (id === undefined) {
    return undefined;
  }
  const shape = B.getShape(id)!;
  if (p.r) {
    for (const c of ['TL', 'TR', 'BL', 'BR']) {
      B.setFloat(shape, `shape/rect/cornerRadius${c}`, p.r);
    }
  }
  if (p.sides) {
    B.setInt(shape, 'shape/polygon/sides', p.sides);
  }
  if (p.ring) {
    B.setFillEnabled(id, false);
    B.setStrokeEnabled(id, true);
    B.setStrokeWidth(id, 24);
    B.setStrokeColor(id, { r: 1, g: 1, b: 1, a: 1 });
  } else if (a.id !== 'line') {
    B.setFillSolidColor(id, 1, 0.52, 0.38);
  }
  return id;
}

/** Fills its part of the library. */
export function stockShapes(sdk: Mixframe): void {
  addShelf(sdk, 'ly.img.vector.shape', SHAPES, (a) => applyShape(sdk, a));
}
