/** Makes the short cut in demo/public/sample out of the reels that cut-film.mjs made: `node scripts/cut-sample.mjs`. Small enough for the repository, for the demo and the pictures of the website. Needs ffmpeg. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
const at = new URL('../demo/public/', import.meta.url).pathname;
/** Reel, first second and length, and where that reel's sound begins in the film. */
const SHOTS = [
  ['hills', 1, 9.3, 2],
  ['bridge', 1, 48, 5.5],
  ['snail', 1, 15, 4],
  ['bat', 1, 28, 3.5],
  ['mushrooms', 2, 75, 5],
  ['kids', 2, 69, 5],
  ['night', 3, 48, 4.5],
];
const REELS = [0, 2138 / 24, 4740 / 24];
mkdirSync(`${at}sample`, { recursive: true });
/** `node scripts/cut-sample.mjs hills` makes one of them only. */
const only = process.argv.slice(2);
for (const [name, reel, from, length] of SHOTS.filter(([name]) => !only.length || only.includes(name))) {
  const out = `${at}sample/${name}.webm`;
  const cut = (start) => ['-ss', String(start), '-t', String(length)];
  execFileSync(
    'ffmpeg',
    [
      ['-y', '-loglevel', 'error'],
      [...cut(from), '-i', `${at}sprite-fright-${reel}.webm`],
      [...cut(REELS[reel - 1] + from), '-i', `${at}sprite-fright-sound.webm`],
      ['-map', '0:v', '-map', '1:a', '-vf', 'scale=1600:-2', '-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0'],
      [
        '-g',
        '24',
        '-row-mt',
        '1',
        '-cpu-used',
        '2',
        '-c:a',
        'libopus',
        '-b:a',
        '80k',
        '-map_metadata',
        '-1',
        out,
      ],
    ].flat(),
  );
  console.log(name, `${(statSync(out).size / 1e6).toFixed(2)} MB`);
}
