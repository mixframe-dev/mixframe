/** Makes the demo's film out of one WebM of Sprite Fright: `node scripts/cut-film.mjs <file.webm>`. The reels are not encoded again. Hosts often take files up to 32 MB only, so the picture comes in five reels, each starting on a shot change, and the sound in one piece. Needs ffmpeg. */
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
const film = process.argv[2];
const to = new URL('../demo/public/', import.meta.url).pathname;
if (!film) {
  console.error('Which file?');
  process.exit(1);
}
/** First frame of each reel, and the end. */
const FRAMES = [0, 2138, 4740, 7470, 11476, 15116];
const RATE = 24;
for (let i = 0; i < FRAMES.length - 1; i++) {
  const out = `${to}sprite-fright-${i + 1}.webm`;
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-ss',
    String(FRAMES[i] / RATE + (i ? 0.02 : 0)),
    '-i',
    film,
    '-map',
    '0:v',
    '-c',
    'copy',
    '-frames:v',
    String(FRAMES[i + 1] - FRAMES[i]),
    '-map_metadata',
    '-1',
    '-avoid_negative_ts',
    'make_zero',
    '-cues_to_front',
    '1',
    out,
  ]);
  // Light copies to cut with: whole frames twice a second. Exports use the reels themselves.
  execFileSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-i',
    out,
    '-an',
    '-vf',
    'scale=1024:428:flags=lanczos',
    '-r',
    '24',
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-b:v',
    '900k',
    '-maxrate',
    '1800k',
    '-bufsize',
    '1800k',
    '-g',
    '12',
    '-keyint_min',
    '12',
    '-sc_threshold',
    '0',
    '-bf',
    '0',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    out.replace('.webm', '-light.mp4'),
  ]);
  console.log(out, (statSync(out).size / 1048576).toFixed(1), 'MB');
}
execFileSync('ffmpeg', [
  '-y',
  '-loglevel',
  'error',
  '-i',
  film,
  '-map',
  '0:a',
  '-c',
  'copy',
  '-map_metadata',
  '-1',
  '-cues_to_front',
  '1',
  `${to}sprite-fright-sound.webm`,
]);
