/**
 * Who may change what. A creator builds a template and marks the parts that stay open; everyone else can
 * change those and nothing more. Checked when an edit is finished, so no path around the interface exists.
 */
import type { SceneEngine } from '../engine';
import type { Block, DesignBlockId, SceneState } from './types';

type Id = DesignBlockId;
export const SCOPES = [
  'text/edit',
  'text/character',
  'fill/change',
  'fill/changeType',
  'stroke/change',
  'shape/change',
  'layer/move',
  'layer/resize',
  'layer/rotate',
  'layer/flip',
  'layer/crop',
  'layer/opacity',
  'layer/blendMode',
  'layer/visibility',
  'layer/clipping',
  'appearance/adjustments',
  'appearance/filter',
  'appearance/effect',
  'appearance/blur',
  'appearance/shadow',
  'appearance/animation',
  'lifecycle/destroy',
  'lifecycle/duplicate',
  'editor/add',
  'editor/select',
  'timeline/change',
  'audio/change',
] as const;
export type Scope = (typeof SCOPES)[number];
const RULES: [RegExp, Scope][] = [
  [/^text\/(text|timings|lists)$/, 'text/edit'],
  [/^(text\/|backgroundColor\/)/, 'text/character'],
  [/^(position\/|transform\/anchor|alwaysOn)/, 'layer/move'],
  [/^(width|height|transform\/scale)/, 'layer/resize'],
  [/^(rotation|transform\/skew)/, 'layer/rotate'],
  [/^flip\//, 'layer/flip'],
  [/^(crop\/|contentFill\/)/, 'layer/crop'],
  [/^opacity$/, 'layer/opacity'],
  [/^blend\//, 'layer/blendMode'],
  [/^(visible|includedInExport)$/, 'layer/visibility'],
  [/^(clipped|modifier\/mask)/, 'layer/clipping'],
  [/^stroke\//, 'stroke/change'],
  [/^dropShadow\//, 'appearance/shadow'],
  [/^(tilt|pin)\//, 'layer/move'],
  [/^(blur|motionBlur)\//, 'appearance/blur'],
  [/^effect\/color/, 'appearance/adjustments'],
  [/^effect\//, 'appearance/effect'],
  [/^(animation|transition|modifier)/, 'appearance/animation'],
  [/^shape\//, 'shape/change'],
  [/^(playback\/(volume|muted|fade)|sound\/|duck\/)/, 'audio/change'],
  [/^(playback\/|group\/|track\/)/, 'timeline/change'],
  [/^fill\/enabled$/, 'fill/changeType'],
  [/^(fill\/|audio\/)/, 'fill/change'],
];
const SLOTS: Partial<Record<keyof Block, Scope>> = {
  fill: 'fill/changeType',
  shape: 'shape/change',
  blur: 'appearance/blur',
  effects: 'appearance/effect',
  modifiers: 'appearance/animation',
  inAnimation: 'appearance/animation',
  loopAnimation: 'appearance/animation',
  outAnimation: 'appearance/animation',
  transition: 'appearance/animation',
  headTransition: 'appearance/animation',
  tailTransition: 'appearance/animation',
  matte: 'layer/clipping',
  transformParent: 'layer/move',
  parent: 'timeline/change',
};
export const scopeOf = (property: string): Scope | null => RULES.find(([r]) => r.test(property))?.[1] ?? null;
const PARTS = [
  'fill',
  'strokeFill',
  'shape',
  'blur',
  'inAnimation',
  'loopAnimation',
  'outAnimation',
  'transition',
  'headTransition',
  'tailTransition',
] as const;

/** A scene becomes a template when something in it is marked as open to change. */
export function isTemplate(state: SceneState): boolean {
  let known = seen.get(state.blocks);
  if (known === undefined) {
    known = Object.values(state.blocks).some(
      (b) =>
        b.props['placeholder/enabled'] === true || Object.entries(b.scopes).some(([k, v]) => v && k !== '*'),
    );
    seen.set(state.blocks, known);
  }
  return known;
}
const seen = new WeakMap<object, boolean>();
export function allowed(
  engine: SceneEngine,
  id: Id | null,
  scope: string,
  state: SceneState = engine.store.state,
): boolean {
  const global = engine.editor.ownScope(scope);
  const role = engine.editor.getRole();
  if (global === 'Allow') {
    return true;
  }
  if (global === 'Deny') {
    return false;
  }
  const own = id === null ? undefined : state.blocks[id]?.scopes;
  if (role === 'Creator') {
    return global === 'Defer' ? (own?.[scope] ?? true) : true;
  }
  if (role === 'Viewer') {
    return false;
  }
  return own?.[scope] ?? own?.['*'] ?? !isTemplate(state);
}
/** The clip or track a part belongs to. */
function ownersOf(state: SceneState): Map<Id, Id> {
  const out = new Map<Id, Id>();
  const walk = (b: Block, owner: Id): void => {
    for (const p of [...PARTS.map((k) => b[k]), ...b.effects, ...b.modifiers]) {
      if (p != null && state.blocks[p] && !out.has(p)) {
        out.set(p, owner);
        walk(state.blocks[p]!, owner);
      }
    }
  };
  for (const b of Object.values(state.blocks)) {
    if (!b.type.includes('/')) {
      walk(b, b.id);
    }
  }
  return out;
}
/** Take back an edit that touches something locked. Returns what was in the way. */
export function keepLocked(engine: SceneEngine): string | null {
  const { store } = engine;
  if (engine.editor.getRole() === 'Creator' && !engine.editor.hasOwnScopes()) {
    return null;
  }
  const before = store.committed;
  const after = store.state;
  if (
    before.scene !== after.scene ||
    (engine.editor.getRole() !== 'Viewer' && !isTemplate(before) && !engine.editor.hasOwnScopes())
  ) {
    return null;
  }
  const was = ownersOf(before);
  const is = ownersOf(after);
  const can = (id: Id, s: string): boolean => allowed(engine, id, s, before);
  const home = (id: Id): Id => was.get(id) ?? is.get(id) ?? id;
  const fresh: Id[] = [];
  const reject = (): string | null => {
    for (const key of new Set([...Object.keys(before.blocks), ...Object.keys(after.blocks)])) {
      const id = Number(key);
      const a = before.blocks[id];
      const b = after.blocks[id];
      if (a === b) {
        continue;
      }
      if (!a) {
        if (b!.type.includes('/')) {
          continue;
        }
        if (
          !can(id, 'editor/add') &&
          !Object.values(before.blocks).some(
            (x) =>
              x.kind === b!.kind &&
              x.type === b!.type &&
              allowed(engine, x.id, 'lifecycle/duplicate', before),
          )
        ) {
          return 'editor/add';
        }
        fresh.push(id);
        continue;
      }
      const owner = home(id);
      if (
        before.blocks[owner]?.type === 'track' ||
        before.blocks[owner]?.type === 'page' ||
        before.blocks[owner]?.type === 'scene'
      ) {
        if (!b) {
          if (a.children.length && a.children.some((c) => before.blocks[c] && !can(c, 'lifecycle/destroy'))) {
            return 'lifecycle/destroy';
          }
          continue;
        }
        const bad = [...new Set([...Object.keys(a.props), ...Object.keys(b.props)])].find(
          (k) => a.props[k] !== b.props[k] && !b.meta[`bind:${k}`] && !can(owner, scopeOf(k) ?? 'editor/add'),
        );
        if (bad) {
          return scopeOf(bad) ?? bad;
        }
        continue;
      }
      if (!b) {
        if (!a.type.includes('/') && !can(id, 'lifecycle/destroy')) {
          return 'lifecycle/destroy';
        }
        continue;
      }
      const swapped =
        Object.keys(b.props).some((k) => /fileURI$/i.test(k) && a.props[k] !== b.props[k]) ||
        (a.fill !== b.fill && a.fill !== null);
      const media = swapped && can(owner, 'fill/change');
      const worded = a.props['text/text'] !== b.props['text/text'] && can(owner, 'text/edit');
      for (const k of new Set([
        ...Object.keys(a.props),
        ...Object.keys(b.props),
        ...Object.keys(a.keyframes),
        ...Object.keys(b.keyframes),
      ])) {
        if (a.props[k] === b.props[k] && a.keyframes[k] === b.keyframes[k]) {
          continue;
        }
        // Linked properties change through their variable. Styles move along with words, and a new file brings its own length and shape.
        if (b.meta[`bind:${k}`] === a.meta[`bind:${k}`] && b.meta[`bind:${k}`] !== undefined) {
          continue;
        }
        if (worded && /^text\/(runs|lists|timings)$|^position\/|^(width|height)/.test(k)) {
          continue;
        }
        if (
          (media || (swappedFill(before, after, owner) && can(owner, 'fill/change'))) &&
          /^(fill\/|audio\/|playback\/(trim|looping)|crop\/|contentFill\/|position\/|width|height)/.test(k)
        ) {
          continue;
        }
        const s = scopeOf(k);
        if (s === null || !can(owner, s)) {
          return s ?? k;
        }
      }
      for (const [slot, s] of Object.entries(SLOTS) as [keyof Block, Scope][]) {
        if (
          JSON.stringify(a[slot]) !== JSON.stringify(b[slot]) &&
          !can(owner, s) &&
          !(slot === 'fill' && media)
        ) {
          return s;
        }
      }
      if (JSON.stringify(a.scopes) !== JSON.stringify(b.scopes)) {
        return 'template';
      }
    }
    return null;
  };
  const bad = reject();
  // What someone adds is theirs to change.
  if (bad === null) {
    for (const id of fresh) {
      if (store.has(id)) {
        store.patch(id, { scopes: { '*': true } });
      }
    }
  }
  return bad;
}
function swappedFill(a: SceneState, b: SceneState, owner: Id): boolean {
  const x = a.blocks[owner];
  const y = b.blocks[owner];
  if (!x || !y) {
    return false;
  }
  if (x.fill !== y.fill) {
    return true;
  }
  const f = x.fill === null ? null : a.blocks[x.fill];
  const g = y.fill === null ? null : b.blocks[y.fill];
  return !!f && !!g && Object.keys(g.props).some((k) => /fileURI$/i.test(k) && f.props[k] !== g.props[k]);
}
