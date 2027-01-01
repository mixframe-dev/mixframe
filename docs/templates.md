# Templates, variables and roles

A template is a saved project with some parts left open. People fill those in through a form, on the canvas, or from a table of data.

## Leave parts open

In Pro, select a clip and turn on **Others can change this** in its settings. Pick what stays open: the words, the picture, the place, the timing. In code:

```js
const { templates } = editor.edits;

templates.open(title);                              // the usual part for its kind: a text's words, a picture's file
templates.open(photo, ['media', 'crop', 'place']);  // or say which: words, look, media, crop, adjust, place, sound, timing, remove
templates.close(photo);
```

## Who may change what

```js
await Mixframe.create('#editor', { role: 'Adopter' });   // or editor.engine.editor.setRole('Adopter')
```

| Role | May change |
| --- | --- |
| `Creator` | Everything. The default |
| `Adopter` | What is open, once anything is. In a project with nothing marked, everything |
| `Viewer` | Nothing |

An edit that touches something locked is taken back when it ends, whether it came from the interface, a command or your own code. The interface hides what can't be used and starts at the form. `engine.editor.asCreator(() => …)` runs your own code with full access. `engine.block.setScopeEnabled(clip, 'layer/move', true)` opens a single scope, and `engine.editor.setGlobalScope('editor/add', 'Allow')` lets people add clips of their own.

The check protects a design from slips. Someone determined can still change what their own browser holds, so check a saved project on your server if it matters.

## Variables

Text shows a variable written as `{{name}}`. Colors, numbers, pictures and fonts are linked to properties.

```js
const { variable, block } = editor.engine;

variable.setString('name', 'Ada');
variable.setColor('brand', { r: 1, g: 0.3, b: 0.2, a: 1 });
block.setVariableBinding(button, 'fill/solid/color', 'brand');
block.setVariableBinding(title, 'fill/solid/color', 'brand');   // both change together from now on
```

`setNumber`, `setImage` and `setTypeface` make the other kinds. `rename` keeps every use working, `detachUses` keeps the current look without the link. Value sets hold other values for the same variables, such as one per language: `const fr = variable.createValueSet('Français'); variable.setString('name', 'Zoé', { set: fr }); variable.setActiveValueSet(fr)`.

## Fill one in

```js
templates.fields();   // [{ name: 'Title', kind: 'text', value }, { name: 'brand', kind: 'color', value }, …]
await templates.fill({ Title: 'Summer sale', brand: '#ff5533', Photo: 'https://…/beach.jpg' });
```

A new file keeps the frame and the length of the one it replaces. A video that is too short starts over.

## Many at once

**Fill in › Make many from a table…** takes a `.csv` file, or rows pasted from a spreadsheet. In code:

```js
await templates.batch(rows, { targetHeight: 1080, onFile: (file, i) => upload(file, rows[i].id) });
```

Every row is checked before the first one is rendered. On a server: `mixframe-editor render template.json --values rows.csv -o out/film.mp4`. See [rendering](./rendering.md).

## Your own shelf of templates

The Templates shelf starts with six. Add saved projects to it by address:

```js
editor.engine.asset.addAssetToSource('ly.img.template', { id: 'intro', label: { en: 'Our intro' }, meta: { kind: 'template', uri: '/templates/intro.json', thumbUri: '/templates/intro.jpg', duration: 5 } });
```

Picking one puts it at the playhead as a single clip. `engine.scene.applyTemplateFromString(scene)` replaces the whole project instead and keeps its frame size.

## The film leader

"Academy leader" on the Templates shelf follows the SMPTE Universal Leader: `PICTURE START` for one frame, 8 to 3 for a second each with the clock wipe and hand going round, 2 for one frame over SMPTE color bars with a one-frame 1 kHz tone at -20 dBFS, then black. The picture starts two seconds after the pop. It is built for the project's frame rate when it is added, with a second counted as 24 frames at 23.976, and goes to the start of the timeline while everything else moves later. Its four colors are template fields. Change the project's rate first: a leader that is already there keeps its times.
