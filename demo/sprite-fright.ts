import type Mixframe from '../src/index';
import type { Starter } from '../src/index';
import { LEADER, leaderLength, starter } from '../src/features/templates/starters';

/** Where each reel of the film starts, in frames, and its end. `scripts/cut-film.mjs` makes the files. */
const REELS = [0, 2138, 4740, 7470, 11476, 15116];
const LENGTH = 629.861;
/** The sound file begins with the few milliseconds its decoder needs to get going. */
const PRE = 0.008;
/** What the demo opens with: a film leader and the whole of Sprite Fright, as reels cut back to back with their sound, and nothing else. (c) Blender Foundation | studio.blender.org, CC BY 4.0. */
export async function spriteFright({ engine, edits: E }: Mixframe): Promise<void> {
  const { block: B, scene, asset } = engine;
  const page = scene.getCurrentPage()!;
  const w = B.getWidth(page);
  const h = B.getHeight(page);
  const rate = 24;
  const mix = 'sprite-fright-sound.webm';
  B.setName(scene.get()!, 'Sprite Fright');
  B.setFloat(scene.get()!, 'scene/frameRate', rate);
  const seconds = (i: number): number => (REELS[i + 1]! - REELS[i]!) / rate;
  const file = (i: number): string => `sprite-fright-${i + 1}.webm`;
  const light = (i: number): string => `sprite-fright-${i + 1}-light.mp4`;
  const { media } = E.interchange;
  for (let i = 0; i < REELS.length - 1; i++) {
    asset.addAssetToSource('ly.img.video.upload', {
      id: file(i),
      label: { en: `Sprite Fright, reel ${i + 1}` },
      meta: {
        uri: file(i),
        mimeType: 'video/webm',
        kind: 'video',
        width: 2048,
        height: 858,
        duration: String(seconds(i)),
      },
    } as never);
  }
  for (let i = 0; i < REELS.length - 1; i++) {
    media.note(file(i), {
      name: `Sprite Fright, reel ${i + 1}`,
      kind: 'video',
      width: 2048,
      height: 858,
      duration: seconds(i),
    });
  }
  media.note(mix, { name: 'Sprite Fright, sound', kind: 'audio', duration: LENGTH });
  asset.addAssetToSource('ly.img.audio.upload', {
    id: 'sprite-fright-sound',
    label: { en: 'Sprite Fright, sound' },
    meta: { uri: mix, mimeType: 'audio/webm', kind: 'audio', duration: String(LENGTH) },
  } as never);
  const leader = await E.templates.insert(await starter(LEADER, w, h, rate), 0);
  const track = B.getParent(leader)!;
  const end = leaderLength(rate);
  B.setName(leader, 'Academy leader');
  B.setName(track, 'Reel');
  const sound = E.newTrack();
  B.setBool(sound, 'track/automaticallyManageBlockOffsets', false);
  B.setEnum(sound, 'track/kind', 'Audio');
  B.setName(sound, 'Sound');
  for (let i = 0; i < REELS.length - 1; i++) {
    const from = REELS[i]! / rate;
    const start = end + from;
    const name = `Sprite Fright, reel ${i + 1}`;
    // The film is wider than the frame, so it plays between black bars, as it was shown.
    // Its size and length are known, so the editor opens before a byte of the film has come in.
    engine.runtime.setProxy(file(i), light(i));
    B.setMetadata(scene.get()!, `proxy:${file(i)}`, light(i));
    const picture = B.create('graphic', true);
    const fill = B.createFill('video', true);
    B.setShape(picture, B.createShape('rect', true));
    B.setString(fill, 'fill/video/fileURI', file(i));
    B.setDouble(fill, 'fill/video/totalDuration', seconds(i));
    B.setFill(picture, fill);
    B.setKind(picture, 'video');
    B.setSize(picture, w, h);
    B.appendChild(track, picture);
    B.setTimeOffset(picture, start);
    B.setDuration(picture, seconds(i));
    B.setTrimLength(fill, seconds(i));
    B.setContentFillMode(picture, 'Contain');
    B.setName(picture, name);
    const a = B.create('audio', true);
    B.setString(a, 'audio/fileURI', mix);
    B.setDouble(a, 'audio/totalDuration', LENGTH);
    B.appendChild(sound, a);
    B.setTimeOffset(a, start);
    B.setTrimOffset(a, from + PRE);
    B.setTrimLength(a, seconds(i));
    B.setDuration(a, seconds(i));
    B.setName(a, name);
    E.cuts.link([picture, a]);
  }
  engine.store.select([]);
  B.setPlaybackTime(page, 0);
  engine.store.clearHistory();
}

/** False when the demo was built without the film, which is not in the repository. */
declare const __FILM__: boolean | undefined;
/** The film as something to start with, where it is there. */
export const FILM: Starter[] =
  typeof __FILM__ === 'undefined' || __FILM__
    ? [
        {
          id: 'sprite-fright',
          name: 'Sprite Fright',
          about: 'The Blender film, cut into five reels',
          thumbUri: 'sprite-fright.jpg',
          open: spriteFright,
        },
      ]
    : [];
