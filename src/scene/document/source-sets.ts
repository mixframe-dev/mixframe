/** The same picture or video in several sizes, and which one to use. */
import { EngineError } from '../../core/errors';
import type { Evaluator } from './evaluator';
import { definitionOf } from './schema';
import type { DesignBlockId, PropertyValue } from './types';

type Id = DesignBlockId;
export interface Source {
  uri: string;
  width: number;
  height: number;
}
export const SETS: Record<string, string> = {
  'fill/image/sourceSet': 'fill/image/imageFileURI',
  'fill/video/sourceSet': 'fill/video/fileURI',
};
export const setOf = (file: string): string | undefined => Object.keys(SETS).find((k) => SETS[k] === file);
export function checkSources(value: unknown): Source[] {
  if (
    !Array.isArray(value) ||
    value.length > 50 ||
    !value.every(
      (s) =>
        s &&
        typeof s.uri === 'string' &&
        s.uri &&
        s.width > 0 &&
        s.height > 0 &&
        Number.isFinite(s.width) &&
        Number.isFinite(s.height),
    )
  ) {
    throw new EngineError('A source set is a list of { uri, width, height }');
  }
  return (value as Source[]).map(({ uri, width, height }) => ({
    uri,
    width: Math.round(width),
    height: Math.round(height),
  }));
}
export const largest = (l: readonly Source[]): Source | undefined =>
  l.reduce<Source | undefined>((a, b) => (!a || b.width > a.width ? b : a), undefined);
/** The smallest that is sharp at a width in pixels, or the largest there is. */
export const sharpest = (l: readonly Source[], width: number): Source | undefined =>
  l.reduce<Source | undefined>(
    (a, b) => (b.width >= width && (!a || b.width < a.width) ? b : a),
    undefined,
  ) ?? largest(l);
/** How wide a clip's picture gets on the page at most, in page units. */
function widest(ev: Evaluator, id: Id, aspect: number): number {
  const start = ev.start(id);
  const length = ev.duration(id);
  let most = 0;
  for (let i = 0; i <= 6; i++) {
    const local = (length * i) / 6;
    const { width, height } = ev.size(id, start + local);
    const [a, b, c, d] = ev.worldMatrix(id, start + local);
    const crop =
      ev.raw<string>(id, 'contentFill/mode') === 'Crop' ? Math.abs(ev.num(id, 'crop/scaleRatio', local)) : 1;
    most = Math.max(
      most,
      Math.max(width, height * aspect) * crop * Math.max(Math.hypot(a, b), Math.hypot(c, d)),
    );
  }
  return most;
}
/** The file to show for a clip on a canvas with `scale` pixels to a page unit. */
export function pickSource(ev: Evaluator, id: Id, fill: Id, scale: number): string {
  const { type } = ev.block(fill);
  const file = type === 'fill/image' ? 'fill/image/imageFileURI' : 'fill/video/fileURI';
  const main = ev.raw<string>(fill, file);
  const set = ev.block(fill).props[setOf(file)!] as unknown as Source[] | undefined;
  if (!set?.length || !Number.isFinite(scale)) {
    return main;
  }
  const top = largest(set)!;
  return sharpest(set, widest(ev, id, top.width / top.height) * scale * 0.95)!.uri;
}
/** Every address in a property: a file, or the files of a source set. */
export function urisOf(key: string, value: unknown): string[] {
  return key in SETS
    ? Array.isArray(value)
      ? (value as Source[]).map((s) => s.uri)
      : []
    : /(FileURI|fileURI|FileUri)$/.test(key) && typeof value === 'string' && value
      ? [value]
      : [];
}
/** The same value with addresses changed. */
export const readdress = (key: string, value: PropertyValue, to: (uri: string) => string): PropertyValue =>
  key in SETS && Array.isArray(value)
    ? ((value as unknown as Source[]).map((s) => ({ ...s, uri: to(s.uri) })) as unknown as PropertyValue)
    : typeof value === 'string'
      ? to(value)
      : value;
export function setKey(type: string, property: string): string {
  if (!(property in SETS) || !definitionOf(type, property)) {
    throw new EngineError(`"${property}" is not a source set of ${type}`);
  }
  return property;
}
