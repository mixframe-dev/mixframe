# Editing, color, motion, sound and masks

Everything here is also a command, so the palette, plugins, the assistant and MCP clients can do it too. `commands.run(id, input)` returns what the command returns.

## Timeline

Video tracks (V1, V2…) sit above the line and count up. Audio tracks (A1, A2…) sit below it and count down. A clip can't be dropped on the wrong side, and the API refuses to mix the two on one track.

**Several clips at once.** Drag over an empty part of the timeline to pick what the box touches, or click clips with Shift. What is picked moves together, in time and to other tracks, and is copied, cut, pasted, duplicated and deleted together. On a phone, press a clip for its menu and choose **Select several**.

**Groups.** Grouped clips stay on their own tracks and are picked, moved, copied and deleted as one. Alt-click picks a single one. To make several pictures and texts one picture that sizes together, use **Combine**. In code: `edits.cuts.group(ids)`, `degroup`, `family(id)`, `shift(ids, seconds, { picture: 1 })`, and the commands `clip.tie`, `clip.untie`, `clip.shift`, `clip.group`.

**3D tilt and corner pin.** In Pro, under Motion. Tilt turns a clip in space around its pivot. Corner pin gives it four corners to drag, for example onto a screen in a shot. Both can be keyframed: `tilt/x`, `tilt/y` (radians), `tilt/distance`, `pin/topLeft/x` and so on, as parts of the clip's size away from where that corner belongs. `clip.pin` takes four points of the frame. Motion blur doesn't follow a moving tilt or pin, and masks are edited on the flat picture.

**Backwards and other speeds.** `clip.reverse` turns a clip around with its sound. A changed speed keeps voices at their natural pitch; `clip.keep-pitch` switches that off for a clip, and the setting `timeline/keepPitch` for all.

**Voiceover.** The microphone button records while the film plays and puts each take on a Voiceover track, which other sound ducks under.

**Lottie.** Drop a `.json` or `.lottie` file. Expressions inside one are not run.

Double-click a clip on the timeline to open its footage in the clip viewer, with the part in use marked. Marking in and out there trims the clip. Clips without footage open their settings.

Keys below are Premiere Pro's, the default set; Final Cut Pro 7, Final Cut Pro and Avid have their own, and everything can be changed (`editor.shortcuts.setPreset('fcp7')`). Where Premiere differs between Windows and a Mac, so does the editor.

| Tool | Key | What it does |
| --- | --- | --- |
| Selection | V | Moves clips and trims edges. ⌘-drag an edge to ripple |
| Track select forward | A | Selects everything from where you click on. Shift takes one track. Drag to move it all |
| Track select backward | ⇧A | The same, up to where you click |
| Ripple edit | B | Trims an edge and closes or opens the timeline behind it |
| Rolling edit | N | Moves a cut without moving anything else |
| Rate stretch | R | Plays the same footage faster or slower to fit |
| Razor | C | Cuts one clip, or every track with Shift |
| Slip | Y | Shows a different part of the footage in the same place |
| Slide | U | Moves a clip between its neighbors, which give and take the time |
| Hand, Zoom | H, Z | Drag the timeline or the picture; click to zoom, Alt to zoom out |
| Type | T | Click in the picture and write |

| Do | Windows | Mac |
| --- | --- | --- |
| Nudge a clip one frame, or five with Shift | Alt+← → | ⌘← → |
| Trim the nearest edit one frame, or five with Shift | Ctrl+← → | ⌥← → |
| Slip one frame, or five with Shift | Ctrl+Alt+← → | ⌥⌘← → |
| Slide one frame, or five with Shift | Alt+, . | ⌥, . |
| Extend the edit to the playhead | E | E |
| Trim to the playhead and close up | Q, W | Q, W |
| Move up or down a track | Alt+↑ ↓ | ⌥↑ ↓ |
| Speed and duration; audio gain | Ctrl+R; G | ⌘R; G |
| Clip volume down or up 1 dB | [ ] | [ ] |
| Turn a clip off or on | Shift+E | ⇧E |
| Paste insert | Ctrl+Shift+V | ⇧⌘V |
| Select the clip at the playhead, the next, the previous | D, Ctrl+↓ ↑ | D, ⌘↓ ↑ |
| Mark clip, mark selection; clear in and out | X, /; Ctrl+Shift+X | X, /; ⌥X |
| Play in to out; play around | Ctrl+Shift+Space; Shift+K | ⌥K; ⇧K |
| Match frame, reverse match frame | F, Shift+R | F, ⇧R |

Also: J K L shuttle, I and O to mark a range, `;` lift, `'` extract, ↑ and ↓ jump between cuts, ⇧⌫ deletes and closes the gap. "Ripple all tracks" in the timeline settings keeps other tracks and markers in sync.

**Links.** A video with sound arrives as two linked clips, one on each side of the line. Linked clips select, move, cut and trim together; hold Alt for one alone. ⌘L links or unlinks a selection. Turn this off with `editor.engine.editor.setSetting('timeline/separateAudio', false)`.

**Groups and nests.** ⌘G groups clips to move and style them as one. ⌥⌘G nests them: one clip with its own tracks inside. Double-click it to step in.

**Adjustment layers** apply their color, effects and blur to everything below them. Give one a mask to limit it to an area.

**Speed ramps** are keyframes on `playback/speed` (0 holds the frame, up to 8×). `edits.cuts.ramp(clip, shape)` makes ready-made ones. Sound follows the speed, and its pitch moves with it.

**Source monitor.** Open a library card with its film button, mark in and out, then insert (`,`) or overwrite (`.`).

## Color

`edits.color(clip, values)` sets any part of a clip's correction and leaves the rest. Values: `temperature`, `tint`, `exposure` (stops), `contrast`, `highlights`, `shadows`, `whites`, `blacks`, `saturation`, `vibrance`, `hue`; wheels `lift`, `gamma`, `gain` and `offset` as `gain/x`, `gain/y`, `gain/level`; curves as points; a secondary under `key/…`; a LUT under `lut/…`; and `amount` for the whole thing. All numbers can be keyframed.

LUTs are `.cube` files, 1D or 3D up to 129 points a side, read with tetrahedral interpolation. `lut/when: 'First'` runs one before the corrections, for camera log footage. Correction works on 8-bit frames as the browser decodes them: there is no HDR or RAW pipeline.

Scopes show a parade, waveform, vectorscope or histogram of the preview.

## Motion

- `motionBlur/enabled` and `motionBlur/shutter` (degrees) blur a clip along its real path: keyframes, animations and parents. Movement inside a transition or of single letters isn't blurred.
- `animation/letters_text` moves text in or out by letter, word or line. `modifier/text` holds a range of letters away from rest; keyframe `start`, `end` or `offset` to sweep it. Besides place, size, turn, blur and opacity, the range can have its own color, outline, slant and letter spacing, and **Spoken words** ties it to the words of a caption.

## Shapes

Select two or more shapes and right-click to join them, cut the upper ones out of the lowest, or keep only where they overlap or differ. Double-click a vector shape to edit its points: click the line to add one, double-click a point to round it, Delete to remove it, Escape when done.

```js
const one = block.combine([a, b], 'Union');          // Difference, Intersection, XOR, Merge
block.convertToShape(rectangle);                     // a rectangle, star… as a path with points
const drawing = block.createFromSVG(source);         // each part a shape of its own
```

SVG text, pictures, masks and filters can't become shapes; keep those files as images.

## Effects and transitions

The shelf holds what an editor reaches for: color correction, LUTs, black and white, tint, invert and a video limiter; Gaussian, directional and zoom blur, sharpen, unsharp mask and denoise; glow, grain, lens and vignette; chroma and luma key; crop, feather and letterbox; and mosaic. Transitions are three dissolves, dips to black and white, wipes, push and slide. Values are in page pixels or fractions of the clip, all can be keyframed, and preview and export draw them the same way.

**Chroma key.** Press *Pick the backdrop in the picture* and click the green or blue. Tolerance decides how much goes, softness how gradual the edge is, and spill removal takes the backdrop's tint off hair and skin. *Show the matte* shows what is kept in white.

**Extras.** Stylized ones such as glitch and halftone are off in every preset. Turn on the `extraEffects` feature to list them. A project that already uses one keeps drawing it either way.

**Paste attributes.** Copy a clip, select others and press Alt+Mod+V. A checklist offers motion, opacity, crop, effects and masks, stroke and shadow, sound, and speed. Speed starts unticked because it changes how long a clip lasts. The command is `clip.paste-attributes`, and `edits.pasteAttributes(clips, which)` does the same from code.

**Reusable clips.** Right-click a clip, such as a lower third, and choose *Make it reusable*. Every copy you add, paste, duplicate or split off then follows it: change the original's color, font, animation or effects and all copies change. A copy keeps its own place in time, length, and whatever you change on it, words included. From a copy you can go to the original, use the copy's look everywhere, undo its changes, or stop following. Originals are listed under Templates with a picture, and stay there when deleted from the timeline as long as a copy uses them.

From code: `block.convertToComponent(clip)`, `block.createInstance(original)`, `getMainComponent`, `resetInstance`, `detachInstance`. `addComponentProperty(original, 'name', textBlock, 'text/text')` publishes a value, and `setComponentProperty(copy, 'name', 'Ada')` fills it in. The commands start with `component.`, so the assistant can place twenty name tags from a list. Variants are not supported yet.

**Left out of exports.** `block.setIncludedInExport(clip, false)` keeps a guide or a note visible while editing and out of every file.

## Sound

**Ducking.** Some sound leads and the rest makes room for it. How far something goes down follows how loud the lead is at each moment: it dips under a loud word, less under a quiet one, and comes back up in the gaps. The curve is worked out from the waveforms on each change, drawn on the clip, and used by preview and export alike. No keyframes are written, so moving a line moves the dip.

- **What leads.** Clips on a track with the Dialogue role, or with "voice", "VO" or "dialogue" in its name. Any other clip can lead too, such as a sound effect: turn on "Duck others under it" in the inspector, or right-click it.
- **Per clip.** "Duck this clip" switches it off or on. In code, `duck/mode` on the clip's sound is `Auto` (go by the track), `Duck`, `Lead` or `Off`.
- **How far.** By default just enough: the clip goes down until the lead's usual level is 12 dB above it, by 3 dB at least and 24 at most. `duck/amount` sets another depth in dB, on a clip or a track; 0 goes back to automatic. Loud moments of the lead reach the whole depth.
- **Per track.** `duck/enabled`, `duck/attack`, `duck/hold`, `duck/release`, `duck/lookahead` in seconds, and `duck/threshold`, the level under which sound never counts. `duck/enabled` on the page switches all of it.

**Files with several soundtracks.** Camera files and mixes can hold more than one. Each arrives as its own clip on its own track, linked to the picture. In the inspector, Sound, Soundtrack switches a clip to another one. In code: `block.getAudioInfoFromVideo(fill)` lists them once the file has been read, `block.createAudioFromVideo(fill, index)` makes a clip of one, and `audio/trackIndex` holds the choice (-1 is the file's main one).

**Mute and solo.** In Pro every audio track has M and S on its header, the same switches as in the mixer. While a track is soloed, the ones you can’t hear are dimmed.

Ctrl-click, or ⌘-click on a Mac, the eye of a video track to see only that track, and M, S or the speaker of an audio track to hear only that one. The same again puts everything back, and what was hidden or muted before stays that way. In code: `track.solo`.

**Strips.** Clips, tracks and the mix each have gain, pan, a four-band EQ with low and high cut, and a compressor (`sound/…`). A soft ceiling at −1 dB ends the chain. The preview runs through the same chain as the export.

**Loudness.** `audio.loudness` measures integrated and short-term LUFS (ITU-R BS.1770) and an estimated true peak. `audio.normalize` matches the mix, or single clips, to a target.

## Masks

`edits.masks.add(clip, 'ellipse')`, or draw one with the pen. A mask is a closed curve with feather, opacity, place, turn and size, all of which can be keyframed, the shape included. Several combine: `Add`, `Subtract`, `Intersect`, `Lighten`, `Darken` or `Difference`. **Expand** (`modifier/mask/expansion`, in pixels) grows a mask, or shrinks it below zero. On a clip, effects run after the mask, so a glow follows the cut shape.

`edits.masks.track(clip, mask, { direction })` follows what is under the mask and writes keyframes. It finds a move, turn and size; it does not follow perspective, and it needs some detail to hold on to. `lostAt` says where it gave up.

`edits.masks.render(clip)` turns a clip's masks into a file: white on black, the size and length of the footage in use. Models of type `video-inpaint` get it as their `mask`, as do image inpainting models when the picture has a mask.

## Calls for larger projects

**One clip on its own.** `block.setSoloPlaybackEnabled(clip, true)`, then `block.setPlaying(clip, true)`, plays that clip while the playhead and everything else on the page stand still. `getPlaybackTime` and `setPlaybackTime` on the clip count from its start. It stops at its end, or repeats when the player loops. It isn't saved.

**One file in several sizes.** `block.addVideoFileURIToSourceSet(fill, 'fill/video/sourceSet', uri)`, or `setSourceSet` with `{ uri, width, height }` for each. The preview plays the smallest that is sharp at its size; a video export always uses the largest. Images work the same with `fill/image/sourceSet`, and there an export also takes the smallest that is sharp. Give every size the same length and the same sound.

**Exports in parts.** Export neighboring stretches with `timeOffset` and `duration`, and the sound once with `exportAudio` as `audio/mp4`. `block.joinVideos(parts, { audioURI })` puts them together without encoding again. A part with another size or other settings is refused.

**The length of the page.** `block.setPageDurationSource(page, clip)` ends the page where that clip ends. `removePageDurationSource` lets go.

**Masks and text animators by other names.** `createMask`, `appendMask` and `getMasks` work on the same masks as the editor, with `mask/mode` (Add, Subtract, Intersect), `mask/feather`, `mask/opacity` and `mask/inverted`. `setShape` gives a mask a shape, used until someone draws its path. `createTextAnimator` and `appendTextAnimator` move a range of letters with `text_animator/positionX`, `positionY`, `scaleX`, `scaleY`, `rotation`, `opacity`, `selectorStart`, `selectorEnd`, `selectorOffset`, `selectorAmount`, `selectorSmoothness`, `selectorBasedOn` and `selectorRandomize`. Positions are in page units. Other properties are refused with an error.
