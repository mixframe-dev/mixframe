import type Mixframe from '../src/index';
import type { Starter } from '../src/index';

/** Seconds of each shot, in the order of the cut. `scripts/cut-sample.mjs` makes the files. */
const SHOTS = [
  ['hills', 'The hills', 2],
  ['bridge', 'The log', 5.5],
  ['snail', 'Ellie and the snail', 4],
  ['bat', 'Rex and the bat', 3.5],
  ['mushrooms', 'The sprites', 5],
  ['kids', 'The kids', 5],
  ['night', 'Night', 4.5],
] as const;

/** Half a minute of Sprite Fright with a title, small enough to come with the repository. (c) Blender Foundation | studio.blender.org, CC BY 4.0. */
async function shortCut({ engine, edits: E }: Mixframe): Promise<void> {
  const { block: B, scene } = engine;
  const [width, height] = [1920, 804];
  E.resizeFrame(width, height);
  B.setFloat(scene.get()!, 'scene/frameRate', 24);
  B.setName(scene.get()!, 'Sprite Fright, short cut');
  const page = scene.getCurrentPage()!;
  const track = (name: string): number => {
    const id = E.newTrack();
    B.setBool(id, 'track/automaticallyManageBlockOffsets', false);
    B.setName(id, name);
    return id;
  };
  const picture = track('Picture');
  const titles = track('Titles');
  const sound = track('Sound');
  B.setEnum(sound, 'track/kind', 'Audio');
  let at = 0;
  for (const [file, name, seconds] of SHOTS) {
    const uri = `sample/${file}.webm`;
    E.interchange.media.note(uri, { name, kind: 'video', width: 1600, height: 670, duration: seconds });
    const clip = B.create('graphic', true);
    const fill = B.createFill('video', true);
    B.setShape(clip, B.createShape('rect', true));
    B.setString(fill, 'fill/video/fileURI', uri);
    B.setDouble(fill, 'fill/video/totalDuration', seconds);
    B.setFill(clip, fill);
    B.setKind(clip, 'video');
    B.setSize(clip, width, height);
    B.appendChild(picture, clip);
    B.setTrimLength(fill, seconds);
    B.setContentFillMode(clip, 'Cover');
    const heard = B.create('audio', true);
    B.setString(heard, 'audio/fileURI', uri);
    B.setDouble(heard, 'audio/totalDuration', seconds);
    B.appendChild(sound, heard);
    B.setTrimLength(heard, seconds);
    for (const id of [clip, heard]) {
      B.setTimeOffset(id, at);
      B.setDuration(id, seconds);
      B.setName(id, name);
    }
    E.cuts.link([clip, heard]);
    at += seconds;
  }
  const title = B.create('text', true);
  B.replaceText(title, 'Sprite Fright');
  B.appendChild(titles, title);
  B.setTimeOffset(title, 0.2);
  B.setDuration(title, 1.7);
  B.setTextFontSize(title, 200);
  B.setTextFontWeight(title, 'bold');
  B.setTextColor(title, { r: 1, g: 1, b: 1, a: 1 });
  B.setEnum(title, 'text/horizontalAlignment', 'Center');
  B.setHeightMode(title, 'Auto');
  B.setWidthMode(title, 'Absolute');
  B.setWidth(title, width);
  B.setPosition(title, 0, 280);
  engine.store.select([]);
  B.setPlaybackTime(page, 0);
  engine.store.clearHistory();
}

export const SAMPLE: Starter = {
  id: 'sample',
  name: 'Sprite Fright, short cut',
  about: 'Half a minute of the Blender film, to try things on',
  thumbUri: 'sprite-fright.jpg',
  open: shortCut,
};
