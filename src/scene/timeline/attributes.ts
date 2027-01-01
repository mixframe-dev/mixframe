/** Paste Attributes: how one clip looks, sits, sounds and runs, put onto others. */
import { EngineError } from '../../core/errors';
import type { SceneEngine } from '../engine';
import { propertiesOf, shortType } from '../document/schema';
import type { DesignBlockId } from '../document/types';

type Id = DesignBlockId;
export const ATTRIBUTES = ['motion', 'opacity', 'crop', 'effects', 'style', 'sound', 'speed'] as const;
export type Attribute = (typeof ATTRIBUTES)[number];
export const ATTRIBUTE_NAMES: Record<Attribute, string> = {
  motion: 'Motion',
  opacity: 'Opacity and blending',
  crop: 'Crop',
  effects: 'Effects and masks',
  style: 'Stroke and shadow',
  sound: 'Volume and sound',
  speed: 'Speed',
};
/** Which properties belong to a group. The first four sit on the clip, sound on its media. */
const MATCH: Partial<Record<Attribute, RegExp>> = {
  motion: /^(position\/|rotation$|flip\/|transform\/|tilt\/|pin\/|motionBlur\/|(width|height)(\/mode)?$)/,
  opacity: /^(opacity|blend\/mode)$/,
  crop: /^(crop\/|contentFill\/)/,
  style: /^(stroke|dropShadow)\//,
  sound: /^(sound\/|playback\/(volume|fadeIn|fadeOut))/,
};

/** What could go from one clip to another. */
export function sharedAttributes(engine: SceneEngine, from: Id, to: Id): Attribute[] {
  const B = engine.block;
  const E = engine.edits;
  const kind = (id: Id): string => shortType(B.getType(id));
  const has = (id: Id, a: Attribute): boolean => {
    if (a === 'effects') {
      return B.supportsEffects(id);
    }
    if (a === 'sound' || a === 'speed') {
      const m = E.mediaOf(id);
      return m !== null;
    }
    return Object.keys(propertiesOf(kind(id))).some((k) => MATCH[a]!.test(k));
  };
  return ATTRIBUTES.filter((a) => has(from, a) && has(to, a));
}

function carry(engine: SceneEngine, from: Id, to: Id, which: RegExp): void {
  const B = engine.block;
  const source = propertiesOf(shortType(B.getType(from)));
  const target = propertiesOf(shortType(B.getType(to)));
  for (const k of Object.keys(source)) {
    if (!which.test(k) || !(k in target)) {
      continue;
    }
    if (B.getTimedKeyframes(to, k).length) {
      B.removeKeyframes(to, k);
    }
    engine.asset.setAny(to, k, structuredClone(engine.runtime.evaluator.raw(from, k)));
    const keys = B.getTimedKeyframes(from, k);
    if (keys.length) {
      B.setTimedKeyframes(to, k, structuredClone(keys));
    }
  }
}

/** `from` must exist, but needn't be on the timeline. Returns what was put on at least one clip. */
export function putAttributes(
  engine: SceneEngine,
  from: Id,
  clips: Id[],
  which: readonly Attribute[] = ATTRIBUTES,
): Attribute[] {
  const B = engine.block;
  const E = engine.edits;
  const done = new Set<Attribute>();
  for (const to of clips) {
    if (to === from) {
      continue;
    }
    if (B.isTransformLocked(to) && which.includes('motion')) {
      throw new EngineError('One of these clips is locked in place');
    }
    for (const a of sharedAttributes(engine, from, to)) {
      if (!which.includes(a)) {
        continue;
      }
      const text = [from, to].some((id) => shortType(B.getType(id)) === 'text');
      if (a === 'effects') {
        // What was there goes, as if the clip had been treated like the other from the start.
        while (B.getEffects(to).length) {
          const e = B.getEffects(to)[0]!;
          B.removeEffect(to, 0);
          if (B.isValid(e)) {
            B.destroy(e);
          }
        }
        B.getEffects(from).forEach((e) => B.appendEffect(to, B.duplicate(e, false)));
        if (B.supportsModifiers(to)) {
          while (B.getModifiers(to).length) {
            const m = B.getModifiers(to)[0]!;
            B.removeModifier(to, 0);
            if (B.isValid(m)) {
              B.destroy(m);
            }
          }
          if (B.supportsModifiers(from)) {
            B.getModifiers(from).forEach((m) => B.appendModifier(to, B.duplicate(m, false)));
          }
        }
        const blur = B.getBlur(from);
        if (blur !== null) {
          B.setBlur(to, B.duplicate(blur, false));
        }
        if (B.supportsBlur(to)) {
          B.setBlurEnabled(to, blur !== null && B.isBlurEnabled(from));
        }
      } else if (a === 'sound') {
        carry(engine, E.mediaOf(from)!, E.mediaOf(to)!, MATCH.sound!);
      } else if (a === 'speed') {
        const m = E.mediaOf(from)!;
        const n = E.mediaOf(to)!;
        const keys = B.getTimedKeyframes(m, 'playback/speed');
        E.setSpeed(to, engine.runtime.evaluator.raw<number>(m, 'playback/speed'));
        if (keys.length) {
          B.setTimedKeyframes(n, 'playback/speed', structuredClone(keys));
          E.refit(to);
        }
        B.setKeepPitch(n, B.isKeepPitch(m));
        B.setReversed(n, B.isReversed(m));
      } else {
        carry(
          engine,
          from,
          to,
          a === 'motion' && text
            ? /^(position\/|rotation$|flip\/|transform\/|tilt\/|pin\/|motionBlur\/)/
            : MATCH[a]!,
        );
      }
      done.add(a);
    }
  }
  return ATTRIBUTES.filter((a) => done.has(a));
}
