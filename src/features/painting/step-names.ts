import type { Block, SceneState } from '../../scene/document/types';

const names = new WeakMap<SceneState, string>();
const KINDS: [RegExp, string][] = [
  [/imageFileURI$/, 'Paint'],
  [/^position\/|^x$|^y$/, 'Move'],
  [/^(width|height)$|^size\//, 'Resize'],
  [/^rotation$|transform\/rotation/, 'Rotate'],
  [/^crop\/|^contentFill\//, 'Crop'],
  [/^opacity$/, 'Opacity'],
  [/^blend\/|blendMode/, 'Blend'],
  [/^effect\/color\//, 'Color'],
  [/^effect\//, 'Effect settings'],
  [/^modifier\/mask\//, 'Mask'],
  [/^text\/text$/, 'Type'],
  [/^text\//, 'Text style'],
  [/^visible$/, 'Show or hide'],
  [/^stroke\//, 'Stroke'],
  [/^dropShadow\//, 'Shadow'],
  [/^fill\//, 'Fill'],
  [/^shape\//, 'Shape'],
];
const kindOf = (b: Block): string =>
  b.type.startsWith('effect/')
    ? 'effect'
    : b.type === 'modifier/mask'
      ? 'mask'
      : ({ text: 'text', graphic: 'layer', adjustment: 'adjustment', group: 'group', page: 'page' }[
          b.type as string
        ] ?? '');

/** What changed between two states, in a word or two. */
export function nameOfStep(before: SceneState, after: SceneState): string {
  let name = names.get(after);
  if (name) {
    return name;
  }
  const [a, b] = [before.blocks, after.blocks];
  const made: string[] = [];
  const gone: string[] = [];
  let changed = '';
  let order = false;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const [x, y] = [a[Number(key)], b[Number(key)]];
    if (x === y) {
      continue;
    }
    if (!x || !y) {
      const kind = kindOf((x ?? y)!);
      if (kind) {
        (x ? gone : made).push(kind);
      }
      continue;
    }
    for (const k of new Set([...Object.keys(x.props), ...Object.keys(y.props)])) {
      if (!changed && x.props[k] !== y.props[k]) {
        changed = KINDS.find(([p]) => p.test(k))?.[1] ?? '';
      }
    }
    order ||= x.children !== y.children;
  }
  const first = (list: string[]): string =>
    ['page', 'group', 'adjustment', 'layer', 'text', 'mask', 'effect'].find((k) => list.includes(k))!;
  name = made.length
    ? `Add ${first(made)}`
    : gone.length
      ? `Delete ${first(gone)}`
      : changed || (order ? 'Reorder' : 'Edit');
  names.set(after, name);
  return name;
}
