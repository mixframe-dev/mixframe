/** Edits the assistant can offer from the timeline alone, no model needed. */
import { basePicture } from '../../scene/still/commands';
import type { Mixframe } from '../../editor/sdk';

export interface Suggestion {
  title: string;
  detail: string;
  icon: string;
  count: string;
  run: () => unknown;
}
/** The same for a picture. */
function forPicture(sdk: Mixframe, page: number): Suggestion[] {
  const { engine, commands } = sdk;
  const base = basePicture({ engine }, page);
  if (base === null) {
    return [];
  }
  const { block: B } = engine;
  const has = (type: string): boolean => B.getEffects(base).some((e) => B.getType(e).endsWith(type));
  const out: Suggestion[] = [];
  if (sdk.ui.hasFeature('cutout') && !sdk.generator.provenance(base)) {
    out.push({
      title: 'Remove the background',
      detail: 'Keep only the subject',
      icon: 'cutout',
      count: '',
      run: () => commands.run('image.cutout', { layer: base }),
    });
  }
  const color = B.getEffects(base).find((e) => B.getType(e).endsWith('effect/color'));
  if (color === undefined || B.getFloat(color, 'effect/color/contrast') === 0) {
    out.push({
      title: 'Give it some punch',
      detail: 'A little contrast and vibrance',
      icon: 'adjust',
      count: '',
      run: () => commands.run('color.correct', { clips: [base], values: { contrast: 0.15, vibrance: 0.25 } }),
    });
  }
  if (!has('edge-vignette')) {
    out.push({
      title: 'Draw the eye in',
      detail: 'Darken the edges softly',
      icon: 'effects',
      count: '',
      run: () => commands.run('clip.effect', { clip: base, effect: 'edge-vignette' }),
    });
  }
  return out;
}
export function suggestions(sdk: Mixframe): Suggestion[] {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const page = engine.scene.getCurrentPage();
  if (page === null) {
    return [];
  }
  if (ev.still) {
    return forPicture(sdk, page);
  }
  const out: Suggestion[] = [];
  const is = (id: number, t: string): boolean => B.getType(id).endsWith(`/${t}`);
  const tracks = B.getChildren(page).filter((t) => is(t, 'track'));
  const sorted = (t: number): number[] => B.getChildren(t).sort((a, b) => ev.start(a) - ev.start(b));
  const video = tracks.filter(
    (t) =>
      B.getChildren(t).some((c) => E.mediaOf(c) !== null && !is(c, 'audio')) &&
      !B.getBool(t, 'track/automaticallyManageBlockOffsets'),
  );
  const gaps = video.flatMap((t) =>
    sorted(t).filter((c, i, all) => ev.start(c) - (i ? ev.end(all[i - 1]!) : 0) > 0.05),
  );
  const plural = (n: number, s: string): string => `${n} ${s}${n === 1 ? '' : 's'}`;
  if (gaps.length) {
    out.push({
      title: 'Close the gaps',
      detail: 'Pull clips together so nothing plays on black',
      icon: 'magnet',
      count: plural(gaps.length, 'gap'),
      run: () => {
        for (const t of video) {
          let at = 0;
          for (const c of sorted(t)) {
            if (ev.start(c) > at) {
              B.setTimeOffset(c, at);
            }
            at = Math.max(at, ev.end(c));
          }
        }
      },
    });
  }
  const cuts = tracks
    .flatMap((t) => sorted(t))
    .filter((c) => !is(c, 'audio') && B.getTransition(c) === null && E.next(c) !== null);
  if (cuts.length) {
    out.push({
      title: 'Soften the cuts',
      detail: 'Add a half-second dissolve to every hard cut',
      icon: 'transition',
      count: plural(cuts.length, 'cut'),
      run: () => {
        for (const c of cuts) {
          E.transition(c, 'cross-fade');
        }
      },
    });
  }
  const all = tracks.flatMap((t) => B.getChildren(t));
  const sounds = all.filter((c) => is(c, 'audio'));
  const pictures = all.filter((c) => !is(c, 'audio'));
  const end = Math.max(0, ...pictures.map((c) => ev.end(c)));
  const long = sounds.filter((s) => end > 0 && ev.end(s) > end + 0.1 && ev.start(s) < end);
  if (long.length) {
    out.push({
      title: 'End the music with the picture',
      detail: 'Trim to the last frame and fade out',
      icon: 'audio',
      count: plural(long.length, 'track'),
      run: () => {
        for (const s of long) {
          E.trimEnd(E.capture(s), end - ev.end(s));
          B.setAudioFadeOut(s, Math.min(1.5, B.getDuration(s) / 2));
        }
      },
    });
  }
  const dry = sounds.filter((s) => !long.includes(s) && B.getDouble(s, 'playback/fadeOut/duration') === 0);
  if (dry.length) {
    out.push({
      title: 'Fade the music out',
      detail: 'Ease the last second and a half to silence',
      icon: 'volume',
      count: plural(dry.length, 'track'),
      run: () => {
        for (const s of dry) {
          B.setAudioFadeOut(s, Math.min(1.5, B.getDuration(s) / 2));
        }
      },
    });
  }
  const still = all.filter((c) => is(c, 'text') && B.getInAnimation(c) === null && !E.lanes(c).length);
  if (still.length) {
    out.push({
      title: 'Bring the titles in',
      detail: 'Rise and fade on every title that just appears',
      icon: 'text',
      count: plural(still.length, 'title'),
      run: () => {
        for (const c of still) {
          const a = B.createAnimation('pan', true);
          B.setFloat(a, 'animation/pan/direction', -Math.PI / 2);
          B.setFloat(a, 'animation/pan/distance', 0.04);
          B.setInAnimation(c, a);
        }
      },
    });
  }
  return out;
}
