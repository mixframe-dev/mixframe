# The document and its API

A scene is a tree: page, tracks, clips. A clip is a `graphic` (a shape plus a fill), `text`, `audio` or a `group`. Fills, shapes, effects and animations are blocks of their own that you attach.

```js
const { block, scene, editor: history } = editor.engine;

const track = block.create('track');
block.setBool(track, 'track/automaticallyManageBlockOffsets', false);
block.appendChild(scene.getCurrentPage(), track);

const title = block.create('text');
block.replaceText(title, 'Hello');
block.setDuration(title, 3);
block.appendChild(track, title);
block.setKeyframes(title, 'opacity', [
  { time: 0, value: { type: 'Float', value: 0 }, easing: { type: 'Bezier', out: { x: 0.3, y: 0 }, in: { x: 0.1, y: 1 } } },
  { time: 1, value: { type: 'Float', value: 1 } },
]);
history.addUndoStep();

const mp4 = await block.exportVideo(scene.getCurrentPage(), { targetWidth: 1280, targetHeight: 720 });
```

Times are seconds, except for keyframes: 0 is the start of the clip and 1 its end. Angles are radians and colors run from 0 to 1. Edits collect until `addUndoStep()`. `import { schema } from '@mixframe/sdk/engine'` lists every block type and property with its default and range. A few methods exist but aren't implemented yet; they throw `NotSupportedError` rather than doing nothing, and the types leave them out.

Beyond single blocks: `block.saveToString(ids)` and `loadFromString(text)` move parts of a scene around, `editor.beginUndoTransaction()` and `endUndoTransaction()` make many calls one undo step, `editor.relocateResource(from, to)` points a project at a file's new address, `editor.createBuffer()` gives media made in the page an address, and `asset.registerApplyMiddleware(fn)` runs your code around every asset that is added.

## Tools and commands

[The guide to these tools](./editing.md) covers each one, its shortcut and its command. In short:

```js
const { edits, commands } = editor;

edits.cuts.ripple(clip, 'end').move(-0.5);                       // trim, and close up behind it
await commands.run('clip.speed-ramp', { clip, shape: 'slow-middle' });
await commands.run('color.correct', { clips: [clip], values: { exposure: 0.4, temperature: 0.1, 'gain/x': 0.1 } });
await commands.run('color.lut', { clips: [clip], uri: '/looks/film.cube', intensity: 0.8 });
await commands.run('audio.duck', { dialogue: [voiceTrack] }); // every other track dips under the words, as far as it needs to
const mask = await commands.run('mask.add', { clip, shape: 'ellipse', feather: 30 });
await commands.run('mask.track', { clip, mask });                // keyframes the mask to what is under it
```

Picture and sound live on separate tracks: video above the line, audio below it.
