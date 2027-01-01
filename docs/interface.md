# What the interface shows

Pick a preset, then turn single features on or off.

```js
const editor = await Mixframe.create('#editor', {
  ui: { preset: 'minimal', features: { shapes: false, transitions: true } },
});
```

| Preset | For |
|---|---|
| `minimal` | Cutting clips, adding titles and music, exporting |
| `default` | Everyday editing. Less used tools are in the Tools menu and in folded sections |
| `advanced` | Every tool and setting, with its own button, and a list to switch features on and off |

All three work on a phone. There the bar at the bottom shows things to add, and changes to the selected clip's settings when you tap one.

## While the editor is open

```js
editor.ui.setPreset('advanced');
editor.ui.setFeature('shapes', false);      // off, whatever the preset
editor.ui.setFeatures({ masks: false, color: null }); // null: back to what the preset says
editor.ui.hasFeature('shapes');             // false
editor.ui.listFeatures();                   // [{ id, label, on }]
```

Your own choices stay when the preset changes. A name that doesn't exist throws and lists the ones that do.

`presetSwitch` is off in every preset. Turn it on to let people change the preset in the View menu. `ui.themes`, a list of `{ id, label, theme }`, offers themes there; without it the menu has Dark and Light.

## Inspector and assistant

Both are closed until someone opens them: from the top bar, by double-clicking a clip, or with a key. Open one from the start with `ui: { side: 'design' }` or `ui: { side: 'assistant' }`. Remove them with the `inspector` and `assistant` features.

## Letting people choose

People see the presets as Simple, Standard and Pro. In `advanced`, the View menu has **Choose features**: a list with a switch for each feature. It never offers what you turned off yourself, and simpler presets ignore it. Turn off `featureChooser` to remove it.

Choices, and keyboard shortcuts, are kept in the browser. To save them with an account:

```js
const editor = await Mixframe.create('#editor', { ui: { remember: false, shortcuts: user.keys } });
editor.ui.choose(user.features);
editor.ui.onChoose((features) => save({ features }));
editor.shortcuts.onChange((keys) => save({ keys }));
```

## Keyboard shortcuts

`premiere` is the default. `fcpx`, `fcp7` and `avid` are the others. People switch sets and change any key under Project, Keyboard shortcuts: on a drawn keyboard, by dragging commands onto keys, or in a list.

```js
editor.shortcuts.setPreset('avid');
editor.shortcuts.bind('selection.split', ['Mod+K', 'S']); // returns the commands that lost a key
editor.shortcuts.reset('selection.split');
editor.shortcuts.bindings();                              // [{ id, name, keys }]
```

`Mod` is ⌘ on a Mac and Ctrl elsewhere. `Ctrl` is the Mac's Control key, and becomes Alt elsewhere. `'R R'` is a double press. Commands a set has no key for keep the Premiere key when it is free. Browsers keep ⌘T, ⌘N and ⌘W for themselves, so the Final Cut sets also have ⌥T for a transition.

## Source and record

Double-clicking footage in the library opens it as the source, beside the record side; on a phone a switch goes between them. Mark in and out on either side, then insert or overwrite. Any three marks decide the fourth; a timeline out without an in places the clip backwards from there. In code:

Drag from the source picture to the timeline, or from the three small buttons beside Insert and Overwrite: picture and sound, picture only, sound only. A ghost shows its real length and where it lands. It replaces what is there; hold Ctrl or ⌘ to insert, Alt to stop snapping. Clicking one of the buttons chooses what Insert and Overwrite use. In a command, `take`, `track` and `soundTrack` say the same (0 is a new track).

Sound files show their waveform. Scroll over it, or drag the ends of the bar below it, to zoom down to single samples. For video, the waveform button shows it under the picture.

## Bins

In `default` and `advanced`, Media opens a Project panel: nested bins, a list with sortable columns or pictures, search through every bin, and sequences beside footage. Drag things into bins, files onto a bin, or several things to the timeline at once. Bins are only labels, kept with the project, so `minimal` shows the same media in one flat library.

```js
const day = await editor.commands.run('bin.create', { name: 'Day 1' });
await editor.commands.run('bin.put', { items: [uri, 'sequence:12'], bin: day });
```

### Thumbnails and fields

Videos, stills and sequences show the frame their playhead is parked on, or the first. The list shows the name and any fields people pick: label, good or no good, tags, comment, description, log note, scene, shot, type, length, frame rate and size, codecs, audio channels, sample rate, media start and end, in and out, reel, date added, file size, bit rate and more, plus fields of their own. Only Label shows by default. This browser remembers the choice.

```js
Mixframe.create('#editor', { ui: { fields: ['label', 'good', 'tags', 'duration'] } });
await editor.commands.run('media.annotate', { items: [uri], label: 'rose', tags: ['sea'], good: true });
```

## Record viewer and Effect Controls

`recordControls` (on in `advanced`) puts the source viewer's controls under the record picture: scrubber with zoom, timecode you can type in, markers, in and out, frame steps, lift, extract, export a frame, overlays, loop and playback resolution.

A clip with sound has a Waveform tab beside Source. `effectControls` (on in `advanced`) adds Effect Controls, `Shift+5`: motion, opacity, masks, speed, effects and volume of the selected clip, with a stopwatch and keyframes for each on a small timeline. Drop effects on it from the library.

### Overlays, rulers and guides

`overlays` (on in `advanced`) adds a button under both viewers: safe margins, crosshair, rule of thirds, a grid, rulers and guides. Drag out of a ruler for a guide, and off the picture to remove it. Arrow keys move the focused one by a pixel, with Shift by ten. Clips snap to guides in the record viewer. Exports never show any of it.

```js
editor.edits.guides.set({ x: [0.5], y: [0.1, 0.9] });     // 0 to 1 across the open sequence
editor.edits.guides.set({ x: [1 / 3] }, 'source');         // one set for all footage
editor.ui.setGlobalStateValue('nle.overlays.record', ['safe', 'thirds', 'guides']);
```

## Rows and full size

The viewers, the timeline and the mixer sit one above the other. Drag the edge between two of them. While the mixer is open, each can be folded to a bar, and one always stays open. `editor.ui.foldRow('viewers', true)` does it from code.

The `~` key shows the panel last clicked at full size, and again or Escape goes back. So does a double-click on a panel's title. `Ctrl+~` plays the film full screen. Both are in the keyboard shortcut editor, as `panel.full` and `preview`.

## Markers

`M` adds one at the playhead, and `M` again on the same spot opens it. Double-click to edit its name, note, color, time and length; drag to move it; right-click for the rest. In the source viewer they belong to the file, so they show on every clip that uses that moment.

```js
await editor.commands.run('marker.add', { name: 'Best take', time: 3, color: 'green', note: 'Use this one', uri });
editor.edits.markers.list(uri); // leave out uri for the open sequence
```

They travel through OTIO, and through XML without colors. An EDL holds only those of the sequence, without notes.

```js
await editor.commands.run('timeline.edit', { uri, kind: 'video', sourceIn: 2, recordIn: 10, recordOut: 14, mode: 'overwrite' });
```

## Several sequences

Every project can hold more than one sequence. With the `sequences` feature (on in `advanced`) they are tabs over the timeline; without it people see only the first, the main one. Each has its own frame size, tracks, markers, playhead and in and out. They share the project's frame rate, text variables and media. A new one asks for its name, frame and rate, and **Sequence settings** in its menu changes them. Without `sequences` the same window is **Project settings** in the Project menu. Both belong to `frameSize`.

```js
const { sequences } = editor.edits;
sequences.list();                                         // [{ id, name, main, open, duration, … }]
await editor.commands.run('sequence.duplicate');          // "Cut" becomes "Cut v2", and opens
await editor.commands.run('sequence.create', { name: 'Vertical', width: 1080, height: 1920 });
sequences.open(id);
```

Exports and every other command work on the open one. Putting one sequence into another adds a copy as a nested clip: later changes to the original don't reach it.

## Levels

A meter for the whole mix sits beside the timeline. Click it for the mixer, which opens below the timeline. Places at or over 0 dB are marked in red, on the ruler for the mix and on the row for a track, and **Fix** turns that channel down just enough. The check runs in the background after an edit. Features: `meters`, `mixer`, `peaks`.

## What a switch covers

Turning a feature off removes its buttons, panel sections, menu items, keyboard shortcuts and command palette entries. It does not change projects: a shape already on the timeline stays and still plays. Code, plugins and the assistant can still use the feature. To limit the assistant and the command API too, use `can` (see [backend.md](backend.md)).

Parts you add yourself always show. To hide one built-in part and not a whole feature, use `editor.feature.disable('ly.img.inspector.crop')` or change the order of its bar.

## Features

### `minimal`

| Feature | What it is |
|---|---|
| `undo` | Undo and redo |
| `title` | Project title |
| `export` | Export |
| `media` | Media library |
| `text` | Text |
| `audio` | Audio library |
| `transform` | Size, rotation and opacity |
| `speed` | Speed |
| `fades` | Fades |
| `split` | Split |
| `duplicate` | Duplicate |
| `delete` | Delete |
| `replace` | Replace media |
| `inspector` | Inspector |
| `sourceMonitor` | Source and record |
| `timelineZoom` | Timeline zoom |
| `contextMenu` | Right-click menus |
| `linking` | Link picture and sound |

### Added by `default`

It leaves out `audio`: sound is in the bins and the library with everything else.

| Feature | What it is |
|---|---|
| `shortcutEditor` | Keyboard shortcut editor |
| `meters` | Level meter |
| `peaks` | Peak warnings |
| `effects` | Effects |
| `transitions` | Transitions |
| `generate` | Generate with models |
| `assistant` | Assistant |
| `captions` | Captions |
| `voiceover` | Voiceover |
| `templates` | Templates |
| `frameSize` | Frame size and rate |
| `project` | Project menu |
| `preview` | Preview |
| `mediaFiles` | Manage media and relinking |
| `otherEditors` | Timelines for other editors |
| `commandPalette` | Command palette |
| `crop` | Crop |
| `styling` | Fill, stroke and shadow |
| `color` | Color correction |
| `masks` | Masks |
| `keyframes` | Keyframes |
| `soundTools` | Equalizer and compressor |
| `ducking` | Ducking |
| `freezeFrame` | Freeze frames |
| `detachAudio` | Detach audio |
| `trimTools` | Trim tools |
| `snapping` | Snapping switch |
| `loop` | Loop playback |
| `adjustmentLayers` | Adjustment layers |
| `mixer` | Mixer |
| `trackControls` | Lock, mute and hide tracks |
| `grouping` | Groups |
| `components` | Reusable clips |
| `markers` | Markers |
| `bins` | Bins |

### Added by `advanced`

| Feature | What it is |
|---|---|
| `audio` | Audio library |
| `shapes` | Shapes |
| `animations` | Animations |
| `templateTools` | Making templates |
| `theme` | Light and dark switch |
| `zoom` | Canvas zoom |
| `layerOrder` | Layer order buttons |
| `blending` | Blend modes, flip and pivot |
| `motionBlur` | Motion blur |
| `perspective` | 3D tilt and corner pin |
| `letterAnimation` | Letter by letter |
| `curvedText` | Curved and warped text |
| `pathTools` | Trim paths and repeat |
| `mattes` | Mask with another clip |
| `shaders` | Your own shaders |
| `scopes` | Scopes |
| `overlays` | Overlays, rulers and guides |
| `recordControls` | Record viewer controls |
| `effectControls` | Effect Controls |
| `nesting` | Nested sequences |
| `ranges` | In and out range |
| `featureChooser` | Feature list |
| `sequences` | Several sequences |
| `variables` | Variables |

### Never on by itself

| Feature | What it is |
|---|---|
| `presetSwitch` | The presets in the View menu |
