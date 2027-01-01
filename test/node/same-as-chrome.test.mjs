/**
 * Node draws what Chrome draws: `npm run build && npm run test:node`. Needs Chrome.
 * `ONLY="blend"` runs some, `KEEP=<folder>` keeps the pictures of those that differ.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as skia from '@napi-rs/canvas';
import { CreativeEngine } from '../../dist/engine.js';
import { installNode } from '../../dist/node.js';
import { createRenderer } from '../../dist/server.js';
import { LIBRARY, TYPES } from '../../dist/testing.js';

const [WIDTH, HEIGHT] = [640, 360];
/** The share of pixels, in percent, that may look different, and the average difference from 0 to 255. */
const [MOST_PIXELS, MOST_DIFFERENCE] = [1, 1.5];
const media = fileURLToPath(new URL('../browser/page/public', import.meta.url));
installNode();

const cases = [];
const add = (name, fill, time = 1) => cases.push({ name, fill, time });
const color = (r, g, b, a = 1) => ({ r, g, b, a });
const typesOf = (family) =>
  Object.keys(TYPES)
    .filter((type) => type.startsWith(`${family}/`))
    .map((type) => type.slice(family.length + 1));

add('shapes', ({ graphic }) => {
  ['rect', 'ellipse', 'star', 'polygon'].forEach((shape, i) => graphic(shape, 20 + i * 150, 40, 120, 120));
});
add('strokes', ({ graphic, block }) => {
  ['Solid', 'Dashed', 'Dotted', 'LongDashed'].forEach((style, i) => {
    const id = graphic('rect', 20 + i * 150, 40, 120, 120);
    block.setStrokeEnabled(id, true);
    block.setStrokeWidth(id, 8);
    block.setStrokeColor(id, color(1, 1, 1));
    block.setStrokeStyle(id, style);
  });
});
add('gradients', ({ graphic, block }) => {
  ['linear', 'radial', 'conical'].forEach((kind, i) => {
    const fill = block.createFill(`gradient/${kind}`);
    block.setGradientColorStops(fill, 'fill/gradient/colors', [
      { color: color(1, 0.2, 0.2), stop: 0 },
      { color: color(0.1, 0.3, 1), stop: 1 },
    ]);
    block.setFill(graphic('rect', 20 + i * 200, 40, 180, 240), fill);
  });
});
add('a path', ({ graphic, block }) => {
  const id = graphic('vector_path', 100, 40, 300, 260);
  const shape = block.getShape(id);
  block.setString(shape, 'shape/vector_path/path', 'M0 100C0 0 100 0 100 50S200 100 200 0V100Z');
  block.setFloat(shape, 'shape/vector_path/width', 200);
  block.setFloat(shape, 'shape/vector_path/height', 100);
  block.setStrokeEnabled(id, true);
  block.setStrokeWidth(id, 6);
  block.setStrokeStyle(id, 'Dashed');
});
add('text', ({ text }) => {
  text('Morning light', 30, 40, 64);
  text('Every frame, yours', 30, 140, 36, 'normal');
  text('Heavy', 30, 220, 48, 'heavy');
});
add('an SVG picture', ({ graphic, block }) => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="260"><circle cx="150" cy="130" r="110" fill="#e55" stroke="#fff" stroke-width="12"/></svg>';
  const fill = block.createFill('image');
  block.setString(fill, 'fill/image/imageFileURI', `data:image/svg+xml,${encodeURIComponent(svg)}`);
  block.setFill(graphic('rect', 100, 40, 300, 260), fill);
});
for (const file of ['dawn', 'tide', 'ember', 'surf']) {
  add(`video ${file}`, ({ video }) => video(`${file}.mp4`), 1.3);
}
for (const mode of ['Multiply', 'Screen', 'Overlay', 'SoftLight', 'Difference', 'Color', 'Luminosity']) {
  add(`blend ${mode}`, async ({ video, graphic, block }) => {
    await video('tide.mp4');
    block.setBlendMode(graphic('ellipse', 120, 40, 400, 280), mode);
  });
}
for (const id of LIBRARY.effects.map((e) => e.id)) {
  add(`effect ${id}`, async ({ video, block }) => {
    block.appendEffect(await video('tide.mp4'), block.createEffect(id));
  });
}
for (const id of typesOf('blur')) {
  add(`blur ${id}`, async ({ video, block }) => {
    const clip = await video('ember.mp4');
    block.setBlur(clip, block.createBlur(id));
    block.setBlurEnabled(clip, true);
  });
}
for (const id of typesOf('transition')) {
  const between = async ({ block, page }) => {
    const track = block.create('track');
    block.appendChild(page, track);
    const options = { parent: track, timeline: { duration: 2 } };
    const first = await block.addVideo('dawn.mp4', WIDTH, HEIGHT, options);
    await block.addVideo('ember.mp4', WIDTH, HEIGHT, options);
    const transition = block.createTransition(id);
    block.setDuration(transition, 1);
    block.setTransition(first, transition);
  };
  add(`transition ${id}`, between, 1.5);
}
for (const id of typesOf('animation')) {
  const moving = ({ text, block }) => {
    const words = text('Hello there', 120, 120, 72);
    const animation = block.createAnimation(id);
    if (id.endsWith('_loop')) {
      block.setLoopAnimation(words, animation);
    } else {
      block.setInAnimation(words, animation);
    }
    block.setDuration(animation, 1.2);
  };
  add(`animation ${id}`, moving, 0.5);
}

async function build(fill) {
  const engine = await CreativeEngine.init({ baseURL: pathToFileURL(`${media}/`).href });
  engine.scene.create('Free', {
    styled: true,
    page: { size: { width: WIDTH, height: HEIGHT }, color: color(0.1, 0.12, 0.2) },
  });
  const { block } = engine;
  const page = engine.scene.getCurrentPage();
  const track = () => {
    const id = block.create('track');
    block.setBool(id, 'track/automaticallyManageBlockOffsets', false);
    block.appendChild(page, id);
    return id;
  };
  await fill({
    block,
    page,
    graphic(shape, x, y, width, height) {
      const id = block.create('graphic');
      const paint = block.createFill('color');
      block.setColor(paint, 'fill/color/value', color(0.9, 0.4, 0.2));
      block.setShape(id, block.createShape(shape));
      block.setFill(id, paint);
      block.setSize(id, width, height);
      block.setPosition(id, x, y);
      block.setDuration(id, 4);
      block.appendChild(track(), id);
      return id;
    },
    text(words, x, y, size, weight = 'bold') {
      const id = block.create('text');
      block.appendChild(track(), id);
      block.replaceText(id, words);
      block.setTextFontSize(id, size);
      block.setTextFontWeight(id, weight);
      block.setFillSolidColor(id, 1, 1, 1, 1);
      block.setPosition(id, x, y);
      block.setDuration(id, 4);
      return id;
    },
    video: (file) => block.addVideo(file, WIDTH, HEIGHT, { parent: track(), timeline: { duration: 4 } }),
  });
  return engine;
}
async function pixels(blob) {
  const picture = await skia.loadImage(Buffer.from(await blob.arrayBuffer()));
  const context = skia.createCanvas(WIDTH, HEIGHT).getContext('2d');
  context.drawImage(picture, 0, 0, WIDTH, HEIGHT);
  return context.getImageData(0, 0, WIDTH, HEIGHT).data;
}
function compare(a, b) {
  let sum = 0;
  let far = 0;
  for (let i = 0; i < a.length; i += 4) {
    const difference = Math.max(...[0, 1, 2].map((k) => Math.abs(a[i + k] - b[i + k])));
    sum += difference;
    far += difference > 32 ? 1 : 0;
  }
  const count = a.length / 4;
  return { share: (far / count) * 100, average: sum / count };
}

const chrome = await createRenderer({ engine: 'chrome', media, concurrency: 1 });
const only = process.env.ONLY && new RegExp(process.env.ONLY);
let failed = 0;
for (const { name, fill, time } of cases.filter((c) => !only || only.test(c.name))) {
  try {
    const engine = await build(fill);
    const own = await engine.block.export(engine.scene.getCurrentPage(), { time });
    const scene = await engine.scene.saveToString();
    engine.dispose();
    const options = { mimeType: 'image/png', time };
    const { outputs } = await chrome.run({ scene, options }, {});
    const { share, average } = compare(await pixels(own), await pixels(outputs[0].blob));
    const alike = share <= MOST_PIXELS && average <= MOST_DIFFERENCE;
    failed += alike ? 0 : 1;
    console.log(
      `${alike ? 'ok  ' : 'FAIL'}  ${name}  ${share.toFixed(2)}% of pixels, ${average.toFixed(2)} on average`,
    );
    if (!alike && process.env.KEEP) {
      mkdirSync(process.env.KEEP, { recursive: true });
      const file = join(process.env.KEEP, name.replace(/\W+/g, '-'));
      writeFileSync(`${file}.node.png`, Buffer.from(await own.arrayBuffer()));
      writeFileSync(`${file}.chrome.png`, Buffer.from(await outputs[0].blob.arrayBuffer()));
    }
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n      ${error.stack}`);
  }
}
await chrome.close();
console.log(failed ? `${failed} of ${cases.length} differ` : 'Node and Chrome agree');
process.exit(failed ? 1 : 0);
