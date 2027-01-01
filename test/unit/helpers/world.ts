/** A headless editor, footage to fill it with, and the rules every timeline must obey whatever is done to it. */
import { expect } from 'vitest';
import { builtinCommands } from '../../../src/scene/commands';
import { createSceneCommands, type SceneCommands } from '../../../src/scene/command-context';
import { CreativeEngine } from '../../../src/engine.entry';
import { Edits } from '../../../src/scene/edits';
import type { SceneState } from '../../../src/scene/document/types';
import { compile } from '../../../src/render/compile';

export interface World {
  engine: CreativeEngine;
  E: Edits;
  C: SceneCommands;
  page: number;
  B: CreativeEngine['block'];
  ev: CreativeEngine['runtime']['evaluator'];
}
export async function world(fps = 25): Promise<World> {
  const engine = await CreativeEngine.init();
  const E = new Edits(engine);
  const C = createSceneCommands(engine, E);
  C.register(builtinCommands());
  // There is no network here, and no decoder.
  engine.runtime.describe = async () => {
    throw new Error('No media in this test');
  };
  engine.runtime.imageSize = async () => {
    throw new Error('No media in this test');
  };
  engine.scene.create('Free', { styled: true, page: { size: { width: 1920, height: 1080 } } });
  engine.block.setFloat(engine.scene.get()!, 'scene/frameRate', fps);
  engine.store.clearHistory();
  return {
    engine,
    E,
    C,
    page: engine.scene.getCurrentPage()!,
    B: engine.block,
    ev: engine.runtime.evaluator,
  };
}
export const track = (w: World, magnetic = false): number => {
  const t = w.B.create('track', true);
  w.B.setBool(t, 'track/automaticallyManageBlockOffsets', magnetic);
  w.B.appendChild(w.page, t);
  return t;
};
/** A video or sound clip from a file of `total` seconds. */
export function shot(
  w: World,
  on: number,
  start: number,
  duration: number,
  o: { trim?: number; total?: number; uri?: string; audio?: boolean; name?: string } = {},
): number {
  const { B } = w;
  const {
    trim = 0,
    total = 60,
    audio = false,
    uri = audio ? 'https://m.test/s.wav' : 'https://m.test/v.mp4',
  } = o;
  const id = B.create(audio ? 'audio' : 'graphic', true);
  let m = id;
  if (audio) {
    B.setDouble(id, 'audio/totalDuration', total);
  } else {
    m = B.createFill('video', true);
    B.setShape(id, B.createShape('rect', true));
    B.setSize(id, 1920, 1080);
    B.setDouble(m, 'fill/video/totalDuration', total);
    B.setInt(m, 'fill/video/width', 1920);
    B.setInt(m, 'fill/video/height', 1080);
    B.setFill(id, m);
  }
  B.setString(m, audio ? 'audio/fileURI' : 'fill/video/fileURI', uri);
  B.setTrimOffset(m, trim);
  B.setTrimLength(m, duration);
  B.setDuration(id, duration);
  if (o.name) {
    B.setName(id, o.name);
  }
  B.appendChild(on, id);
  if (!w.ev.isAutoTrack(on)) {
    B.setTimeOffset(id, start);
  }
  return id;
}
export const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;
/** Start, length and first source second of a clip. */
export const at = (w: World, id: number): number[] => {
  const m = w.E.mediaOf(id);
  return [w.ev.start(id), w.ev.duration(id), ...(m === null ? [] : [w.B.getTrimOffset(m)])].map(r3);
};
export const row = (w: World, t: number): number[][] => w.E.cuts.clips(t).map((c) => at(w, c));
/** The document as plain data, without what is only remembered about files. */
export const plain = (s: SceneState): unknown =>
  JSON.parse(
    JSON.stringify({
      ...s,
      blocks: Object.fromEntries(
        Object.entries(s.blocks)
          .sort(([a], [b]) => Number(a) - Number(b))
          .map(([k, b]) => [
            k,
            {
              ...b,
              meta: Object.fromEntries(Object.entries(b.meta).filter(([m]) => !m.startsWith('media:'))),
            },
          ]),
      ),
    }),
  );
/** Things that may never be true. */
export function sound(w: World, why = ''): void {
  const { engine, B, ev, E } = w;
  const { blocks, scene } = engine.store.state;
  const bad: string[] = [];
  const say = (s: string): void => void bad.push(s);
  const seen = new Set<number>();
  const visit = (id: number, parent: number | null): void => {
    const b = blocks[id];
    if (!b) {
      say(`block ${id} is missing`);
      return;
    }
    if (seen.has(id)) {
      say(`block ${id} is in two places`);
    }
    seen.add(id);
    if (b.parent !== parent) {
      say(`${b.type} ${id} says its parent is ${b.parent}, but it is in ${parent}`);
    }
    for (const [k, v] of Object.entries(b.props)) {
      if (typeof v === 'number' && !Number.isFinite(v)) {
        say(`${b.type} ${id} ${k} is ${v}`);
      }
    }
    for (const [k, l] of Object.entries(b.keyframes)) {
      l.forEach((x, i) => {
        if (!Number.isFinite(x.time) || (i && x.time < l[i - 1]!.time)) {
          say(`${b.type} ${id} ${k} keyframes are out of order`);
        }
      });
    }
    b.children.forEach((c) => visit(c, id));
  };
  if (scene !== null) {
    visit(scene, null);
  }
  for (const b of Object.values(blocks)) {
    for (const part of [
      b.fill,
      b.shape,
      b.blur,
      b.transition,
      b.headTransition,
      b.tailTransition,
      b.inAnimation,
      b.outAnimation,
      ...b.effects,
      ...b.modifiers,
    ]) {
      if (part !== null && part !== undefined && !blocks[part]) {
        say(`${b.type} ${b.id} points at ${part}, which is gone`);
      }
    }
  }
  for (const t of Object.values(blocks).filter((b) => b.type === 'track' && b.parent !== null)) {
    const clips = [...t.children].sort((a, b) => ev.start(a) - ev.start(b));
    const kinds = new Set(clips.map((c) => (blocks[c]!.type === 'audio' ? 'audio' : 'video')));
    if (kinds.size > 1) {
      say(`track ${t.id} mixes picture and sound`);
    }
    clips.forEach((c, i) => {
      const next = clips[i + 1];
      const s = ev.start(c);
      const d = ev.duration(c);
      const m = E.mediaOf(c);
      if (!(d > 0)) {
        say(`clip ${c} lasts ${d}`);
      }
      if (blocks[t.parent!]!.type === 'page' && s < -1e-6) {
        say(`clip ${c} starts at ${s}`);
      }
      const mix = B.getTransition(c);
      if (next !== undefined && ev.start(next) < s + d - (mix === null ? 0 : B.getDuration(mix)) - 0.005) {
        say(`clips ${c} and ${next} overlap by ${s + d - ev.start(next)}`);
      }
      if (m !== null && !B.isLooping(m)) {
        const trim = B.getTrimOffset(m);
        const total = B.getAVResourceTotalDuration(m);
        const use = ev.remap(m).at(d);
        if (trim < -1e-6 || trim + use > total + 0.02) {
          say(`clip ${c} plays ${trim} to ${trim + use} of a file ${total} long`);
        }
      }
    });
  }
  const doc = compile(ev, w.page);
  for (const c of Object.values(doc.clips)) {
    if (!(c.durationUs > 0) || c.startUs < 0 || !doc.tracks[c.trackId]) {
      say(`the player was given a bad clip ${c.id}: ${c.startUs} for ${c.durationUs}`);
    }
  }
  expect(bad, why).toEqual([]);
}
/** Same numbers every run, so a failure can be repeated. */
export function dice(seed: number): {
  n(): number;
  int(a: number, b: number): number;
  pick<T>(l: readonly T[]): T;
} {
  let s = seed >>> 0;
  const n = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { n, int: (a, b) => a + Math.floor(n() * (b - a + 1)), pick: (l) => l[Math.floor(n() * l.length)]! };
}
