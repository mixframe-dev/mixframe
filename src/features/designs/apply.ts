/** Putting a design, a sticker or a frame on the page. */
import type { SceneEngine } from '../../scene/engine';
import type { DesignBlockId } from '../../scene/document/types';
import { rgb } from '../../editor/library';
import { basePicture } from '../../scene/still/commands';
import type { Design, Layer } from './designs';
import { FACES } from './faces';
import { STICKERS, type StickerId } from './stickers';

type Id = DesignBlockId;
/** Where a photo goes, until there is one. */
export const EMPTY = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 80 80"><path fill="#b9bfd0" d="M0 0h80v80H0z"/><g fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"><rect x="26" y="29" width="28" height="22" rx="3"/><path d="m27 48 8-9 6 6 4-4 8 8"/><circle cx="46" cy="36" r="2"/></g></svg>',
)}`;

function path({ block: B }: SceneEngine, id: StickerId): Id {
  const shape = B.createShape('vector_path', true);
  B.setString(shape, 'shape/vector_path/path', STICKERS[id][1]);
  B.setEnum(shape, 'shape/vector_path/fillRule', 'EvenOdd');
  return shape;
}
export function sticker(engine: SceneEngine, id: StickerId, color: string): Id {
  const { block: B } = engine;
  const made = B.create('graphic', true);
  B.setShape(made, path(engine, id));
  B.setFill(made, B.createFill('color', true));
  const c = rgb(color);
  B.setFillSolidColor(made, c.r, c.g, c.b, 1);
  B.setName(made, STICKERS[id][0]);
  return made;
}
export function frame(engine: SceneEngine, uri: string, mask?: StickerId | 'circle', radius = 0): Id {
  const { block: B } = engine;
  const made = B.create('graphic', true);
  const shape =
    mask === 'circle'
      ? B.createShape('ellipse', true)
      : mask
        ? path(engine, mask)
        : B.createShape('rect', true);
  if (!mask) {
    for (const c of ['TL', 'TR', 'BL', 'BR']) {
      B.setFloat(shape, `shape/rect/cornerRadius${c}`, radius);
    }
  }
  B.setShape(made, shape);
  const fill = B.createFill('image', true);
  B.setString(fill, 'fill/image/imageFileURI', uri);
  B.setFill(made, fill);
  B.setEnum(made, 'contentFill/mode', 'Cover');
  B.setName(made, 'Photo');
  return made;
}
function make(engine: SceneEngine, l: Layer, uri: string): Id {
  const { block: B } = engine;
  switch (l.is) {
    case 'photo':
      return frame(engine, uri, l.mask, l.radius);
    case 'sticker':
      return sticker(engine, l.sticker, l.color);
    case 'text': {
      const id = B.create('text', true);
      B.replaceText(id, l.text);
      B.setTypeface(id, FACES[l.face]);
      B.setTextFontWeight(id, (l.weight ?? 'normal') as 'normal');
      if (l.italic) {
        B.setTextFontStyle(id, 'italic');
      }
      B.setTextFontSize(id, l.size);
      B.setFloat(id, 'text/lineHeight', l.line ?? 1.2);
      B.setFloat(id, 'text/letterSpacing', l.spacing ?? 0);
      B.setEnum(id, 'text/horizontalAlignment', l.align ?? 'Left');
      const c = rgb(l.color);
      B.setFillSolidColor(id, c.r, c.g, c.b, 1);
      return id;
    }
    default: {
      const id = B.create('graphic', true);
      const shape = B.createShape(l.is === 'rect' ? 'rect' : 'ellipse', true);
      if (l.is === 'rect') {
        for (const c of ['TL', 'TR', 'BL', 'BR']) {
          B.setFloat(shape, `shape/rect/cornerRadius${c}`, l.radius ?? 0);
        }
      }
      B.setShape(id, shape);
      B.setFill(id, B.createFill('color', true));
      const c = rgb(l.color);
      B.setFillSolidColor(id, c.r, c.g, c.b, 1);
      return id;
    }
  }
}
/** The photo last seen in an editor, for the next design with a place for one. */
const last = new WeakMap<SceneEngine, string>();

/** Lays a design out on a page, in place of what was there. A picture that was open goes into its photos. */
export function layOut(engine: SceneEngine, design: Design, page: Id): void {
  const { block: B } = engine;
  const base = basePicture({ engine }, page);
  const now = base === null ? '' : B.getString(B.getFill(base)!, 'fill/image/imageFileURI');
  if (now && now !== EMPTY) {
    last.set(engine, now);
  }
  const uri = last.get(engine) ?? EMPTY;
  for (const id of [...B.getChildren(page)]) {
    B.destroy(id);
  }
  B.setSize(page, design.width, design.height);
  const c = rgb(design.color);
  B.setFillSolidColor(page, c.r, c.g, c.b, 1);
  B.setName(page, design.label);
  for (const l of design.layers) {
    const id = make(engine, l, uri);
    B.appendChild(page, id);
    if (l.is === 'text') {
      B.setWidthMode(id, 'Absolute');
      B.setHeightMode(id, 'Auto');
      B.setWidth(id, l.w);
    } else {
      B.setSize(id, l.w, l.h ?? l.w);
    }
    B.setPosition(id, l.x, l.y);
    if (l.turn) {
      B.setRotation(id, (l.turn * Math.PI) / 180);
    }
  }
}
