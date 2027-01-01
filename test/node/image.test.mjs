/** Opens, crops and exports a picture and draws an animation in Node, without a browser. Part of `npm run test:node`. */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { builtinCommands, createSceneCommands } from '../../dist/agent.js';
import { CreativeEngine } from '../../dist/engine.js';
import { installNode } from '../../dist/node.js';

const folder = mkdtempSync(join(tmpdir(), 'mixframe-'));
installNode({ document: true });
const canvas = createCanvas(400, 300);
const context = canvas.getContext('2d');
context.fillStyle = '#f00';
context.fillRect(0, 0, 200, 300);
context.fillStyle = '#00f';
context.fillRect(200, 0, 200, 300);
const file = join(folder, 'picture.png');
writeFileSync(file, canvas.toBuffer('image/png'));

const engine = await CreativeEngine.init();
await engine.scene.createDesignFromImage(pathToFileURL(file).href);
const commands = createSceneCommands(engine);
commands.register(builtinCommands());
await commands.run('image.crop', { x: 250, y: 0, width: 150, height: 300 });
const blob = await engine.block.export(engine.scene.getCurrentPage(), { mimeType: 'image/png' });
const made = await loadImage(Buffer.from(await blob.arrayBuffer()));
assert.deepEqual([made.width, made.height], [150, 300]);
const out = createCanvas(150, 300).getContext('2d');
out.drawImage(made, 0, 0);
const [red, , blue] = out.getImageData(20, 150, 1, 1).data;
assert.ok(red < 5 && blue > 250, `blue, not ${red}, ${blue}`);
console.log('A picture was cropped and exported in Node');

const flat = (k) => ({ a: 0, k });
const lottie = {
  v: '5.7.0',
  fr: 30,
  ip: 0,
  op: 60,
  w: 200,
  h: 200,
  assets: [],
  layers: [
    {
      ty: 4,
      ip: 0,
      op: 60,
      st: 0,
      bm: 0,
      ddd: 0,
      ind: 1,
      sr: 1,
      ao: 0,
      ks: { o: flat(100), r: flat(0), p: flat([100, 100, 0]), a: flat([0, 0, 0]), s: flat([100, 100, 100]) },
      shapes: [
        {
          ty: 'gr',
          it: [
            { ty: 'rc', d: 1, s: flat([120, 120]), p: flat([0, 0]), r: flat(0) },
            { ty: 'fl', c: flat([1, 0, 0, 1]), o: flat(100) },
            { ty: 'tr', p: flat([0, 0]), a: flat([0, 0]), s: flat([100, 100]), r: flat(0), o: flat(100) },
          ],
        },
      ],
    },
  ],
};
writeFileSync(join(folder, 'square.json'), JSON.stringify(lottie));
engine.scene.createVideo({ page: { size: { width: 200, height: 200 } } });
await engine.block.addLottie(pathToFileURL(join(folder, 'square.json')).href);
const frame = await engine.block.export(engine.scene.getCurrentPage(), { mimeType: 'image/png', time: 0.5 });
out.drawImage(await loadImage(Buffer.from(await frame.arrayBuffer())), 0, 0);
assert.deepEqual([...out.getImageData(100, 100, 1, 1).data.slice(0, 3)], [255, 0, 0]);
console.log('A Lottie animation was drawn in Node');
process.exit(0);
