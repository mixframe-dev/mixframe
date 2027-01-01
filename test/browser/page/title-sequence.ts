import type Mixframe from '../../../src/index';

const at = (file: string): string => new URL(file, document.baseURI).href;
/** Files to try, on the Media shelf. */
function library(engine: Mixframe['engine']): void {
  const { asset } = engine;
  for (const [file, label, duration] of [
    ['dawn.mp4', 'Dawn', 8],
    ['tide.mp4', 'Tide', 8],
    ['ember.mp4', 'Ember', 8],
    ['surf.mp4', 'Surf', 8],
  ] as const) {
    asset.addAssetToSource('ly.img.video.upload', {
      id: file,
      label: { en: label },
      meta: {
        uri: at(file),
        mimeType: 'video/mp4',
        kind: 'video',
        width: 1280,
        height: 720,
        duration: String(duration),
      },
    } as never);
  }
  asset.addAssetToSource('ly.img.audio.upload', {
    id: 'music',
    label: { en: 'Low hum' },
    meta: { uri: at('music.mp3'), mimeType: 'audio/mpeg', kind: 'audio', duration: '12' },
  } as never);
}
/** A short title sequence that shows what the document can hold. */
export async function titleSequence({ engine }: Mixframe): Promise<void> {
  const { block: B, scene } = engine;
  const page = scene.getCurrentPage()!;
  B.setName(scene.get()!, 'Launch film');
  library(engine);
  const track = (name: string): number => {
    const t = B.create('track', true);
    B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
    B.setName(t, name);
    B.appendChild(page, t);
    return t;
  };
  const ease = { type: 'Preset', preset: 'EaseInOutQuart' } as const;
  const key = (time: number, value: number) => ({
    time,
    value: { type: 'Float' as const, value },
    easing: ease,
  });

  const footage = B.create('track', true);
  B.setName(footage, 'Footage');
  B.appendChild(page, footage);
  const shots: number[] = [];
  for (const [file, name, seconds] of [
    ['dawn.mp4', 'Dawn', 4],
    ['tide.mp4', 'Tide', 4],
    ['ember.mp4', 'Ember', 4],
  ] as const) {
    const id = await B.addVideo(at(file), 1920, 1080, { parent: footage, timeline: { duration: seconds } });
    B.setName(id, name);
    shots.push(id);
  }
  for (const [i, type] of ['cross-zoom', 'cross-fade'].entries()) {
    const t = B.createTransition(type, true);
    B.setDuration(t, 0.8);
    B.setTransition(shots[i]!, t);
  }

  const rings = track('Rings');
  const ring = B.create('graphic', true);
  B.setName(ring, 'Ring');
  B.setShape(ring, B.createShape('ellipse', true));
  B.setFill(ring, B.createFill('color', true));
  B.setFillEnabled(ring, false);
  B.setStrokeEnabled(ring, true);
  B.setStrokeWidth(ring, 10);
  B.setStrokeColor(ring, { r: 1, g: 1, b: 1, a: 0.9 });
  B.setSize(ring, 620, 620);
  B.setPosition(ring, 650, 230);
  B.setDuration(ring, 3.6);
  B.appendChild(rings, ring);
  const trim = B.createModifier('trim', true);
  B.setTimedKeyframes(trim, 'modifier/trim/end', [key(0, 0), key(1.6, 1)]);
  B.appendModifier(ring, trim);
  B.setTimedKeyframes(ring, 'rotation', [key(0, -1.2), key(3.4, 0.6)]);
  B.setTimedKeyframes(ring, 'opacity', [key(2.6, 1), key(3.4, 0)]);

  const titles = track('Titles');
  const text = (
    content: string,
    size: number,
    start: number,
    length: number,
    weight = 'extraBold',
  ): number => {
    const id = B.create('text', true);
    B.appendChild(titles, id);
    B.replaceText(id, content);
    B.setTextFontSize(id, size);
    B.setTextFontWeight(id, weight);
    B.setFloat(id, 'text/letterSpacing', -0.025);
    B.setFillSolidColor(id, 1, 1, 1, 1);
    B.setTimeOffset(id, start);
    B.setDuration(id, length);
    B.setPosition(id, 960 - B.getFrameWidth(id) / 2, 540 - B.getFrameHeight(id) / 2);
    return id;
  };
  const first = text('Morning light', 170, 0.4, 3);
  const y = B.getPositionY(first);
  B.setTimedKeyframes(first, 'position/y', [key(0, y + 90), key(0.9, y)]);
  B.setTimedKeyframes(first, 'opacity', [key(0, 0), key(0.7, 1), key(2.3, 1), key(2.9, 0)]);
  const last = text('Every frame, yours', 130, 8.2, 2.2);
  const inn = B.createAnimation('blur', true);
  const out = B.createAnimation('fade', true);
  B.setInAnimation(last, inn);
  B.setOutAnimation(last, out);

  const sound = track('Music');
  const music = B.create('audio', true);
  B.setString(music, 'audio/fileURI', at('music.mp3'));
  B.setName(music, 'Low hum');
  B.appendChild(sound, music);
  await B.forceLoadAVResource(music);
  B.setDuration(music, B.getDuration(footage));
  B.setAudioFadeOut(music, 1.5);
  B.setPlaybackTime(page, 1.6);
  engine.store.clearHistory();
}
