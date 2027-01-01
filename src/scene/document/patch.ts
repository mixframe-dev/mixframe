/** Changes between two documents, small enough to send and precise enough to merge. */
import type { Block, SceneState, Variable } from './types';

type Fields = Record<string, unknown>;
export interface BlockPatch {
  create?: Block;
  remove?: true;
  /** Whole fields, except the maps, which merge key by key; `null` in `drop` lists removed keys. */
  set?: Fields;
  maps?: Record<string, Fields>;
  drop?: Record<string, string[]>;
}
export interface DocumentPatch {
  blocks: Record<number, BlockPatch>;
  variables?: Record<string, Variable | null>;
  markers?: SceneState['markers'];
  scene?: number | null;
}
const MAPS = ['props', 'keyframes', 'meta', 'scopes'] as const;
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export function diff(a: SceneState, b: SceneState): DocumentPatch | null {
  const blocks: DocumentPatch['blocks'] = {};
  const out: DocumentPatch = { blocks };
  if (a.blocks !== b.blocks) {
    for (const key of new Set([...Object.keys(a.blocks), ...Object.keys(b.blocks)])) {
      const id = Number(key);
      const x = a.blocks[id];
      const y = b.blocks[id];
      if (x === y) {
        continue;
      }
      if (!x) {
        blocks[id] = { create: y };
        continue;
      }
      if (!y) {
        blocks[id] = { remove: true };
        continue;
      }
      const p: BlockPatch = {};
      for (const f of Object.keys(y) as (keyof Block)[]) {
        if (same(x[f], y[f])) {
          continue;
        }
        if (!(MAPS as readonly string[]).includes(f)) {
          (p.set ??= {})[f] = y[f];
          continue;
        }
        const m = x[f] as Fields;
        const n = y[f] as Fields;
        for (const k of Object.keys(n)) {
          if (!same(m[k], n[k])) {
            ((p.maps ??= {})[f] ??= {})[k] = n[k];
          }
        }
        const gone = Object.keys(m).filter((k) => !(k in n));
        if (gone.length) {
          (p.drop ??= {})[f] = gone;
        }
      }
      if (Object.keys(p).length) {
        blocks[id] = p;
      }
    }
  }
  if (!same(a.variables, b.variables)) {
    out.variables = Object.fromEntries(
      [...new Set([...Object.keys(a.variables), ...Object.keys(b.variables)])]
        .filter((k) => !same(a.variables[k], b.variables[k]))
        .map((k) => [k, b.variables[k] ?? null]),
    );
  }
  if (!same(a.markers, b.markers)) {
    out.markers = b.markers;
  }
  if (a.scene !== b.scene) {
    out.scene = b.scene;
  }
  return Object.keys(blocks).length || out.variables || out.markers || out.scene !== undefined ? out : null;
}
export function applyPatch(state: SceneState, patch: DocumentPatch): SceneState {
  const blocks = { ...state.blocks };
  for (const [key, p] of Object.entries(patch.blocks)) {
    const id = Number(key);
    if (p.remove) {
      delete blocks[id];
      continue;
    }
    if (p.create) {
      blocks[id] = p.create;
      continue;
    }
    const block = blocks[id];
    if (!block) {
      continue;
    }
    const next = { ...block, ...p.set } as unknown as Fields;
    for (const [f, v] of Object.entries(p.maps ?? {})) {
      next[f] = { ...(next[f] as Fields), ...v };
    }
    for (const [f, keys] of Object.entries(p.drop ?? {})) {
      next[f] = Object.fromEntries(Object.entries(next[f] as Fields).filter(([k]) => !keys.includes(k)));
    }
    blocks[id] = next as unknown as Block;
  }
  const variables = { ...state.variables };
  for (const [k, v] of Object.entries(patch.variables ?? {})) {
    if (v === null) {
      delete variables[k];
    } else {
      variables[k] = v;
    }
  }
  return repair({
    blocks,
    variables,
    markers: patch.markers ?? state.markers,
    scene: patch.scene !== undefined ? patch.scene : state.scene,
  });
}
/** Merged edits can disagree about who owns whom. Parents win over lists, and nothing dangles. */
function repair(state: SceneState): SceneState {
  const { blocks } = state;
  const has = (id: number | null): boolean => id !== null && !!blocks[id];
  const homeless = new Map<number, number[]>();
  for (const b of Object.values(blocks)) {
    if (b.parent !== null && has(b.parent) && !blocks[b.parent]!.children.includes(b.id)) {
      homeless.set(b.parent, [...(homeless.get(b.parent) ?? []), b.id]);
    }
  }
  for (const b of Object.values(blocks)) {
    const fix: Fields = {};
    const extra = (homeless.get(b.id) ?? []).sort((x, y) => x - y);
    const children = [...new Set(b.children)].filter((c) => blocks[c]?.parent === b.id);
    if (extra.length || children.length !== b.children.length) {
      fix.children = [...children, ...extra];
    }
    for (const f of ['effects', 'modifiers'] as const) {
      if (b[f].some((x) => !has(x))) {
        fix[f] = b[f].filter(has);
      }
    }
    for (const f of [
      'parent',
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
      'transformParent',
    ] as const) {
      if (b[f] != null && !has(b[f])) {
        fix[f] = null;
      }
    }
    if (b.matte && !has(b.matte.source)) {
      fix.matte = null;
    }
    if (Object.keys(fix).length) {
      blocks[b.id] = { ...b, ...fix } as Block;
    }
  }
  return state;
}
