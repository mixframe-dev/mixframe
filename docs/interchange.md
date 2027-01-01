# Other editors and media

Take a cut to Premiere, Resolve and others, or start from theirs. **Export, Timeline for another editor** and **Project, Import a timeline** do it from the interface; dropping a file on the editor works too.

| | OTIO | Final Cut Pro 7 XML | EDL (CMX 3600) |
|---|---|---|---|
| Tracks, cuts, trims, gaps | Yes | Yes | One video track per file, four of sound |
| Transitions | Dissolves | Dissolves, dips, wipes | Dissolves |
| Constant speed, freeze frames | Yes | Yes | Yes |
| Markers, nested sequences | Yes | Yes | Markers |
| Position, size, rotation | Still, for Resolve | With keyframes | No |
| Opacity, sound levels, ducking | No | With keyframes | No |
| Titles | No | Plain text | No |

A speed ramp becomes a row of clips, each at one speed. Color, effects, masks, adjustment layers, shapes and ready-made animations are left out. Every export and import returns `notes` that say what changed. AAF and the newer Final Cut `.fcpxml` are not supported.

```js
const { interchange } = editor.edits;
const { file, notes } = await interchange.exportTimeline({ format: 'otio', media: true });
const { clips, offline } = await interchange.importTimeline(file, { mode: 'replace', files: pickedFiles, frameRate: 24 });
```

- **`media: true`** gives one zip with the original files beside the timeline (`.otioz` for OTIO).
- **`media: 'used'`** packs only the parts on the timeline, with `handles` seconds either side (1 by default). Packets are copied, not encoded, so a part starts on the last full picture before its handle. MOV and MP4 copies keep their source timecode and reel. A file that can't be cut this way goes in whole, with a note.
- **`folder`** is where the media sits on the other computer, such as `/Volumes/Raid/Film`, so clips open already linked.
- **`mode: 'add'`** puts the timeline at the playhead as one nested clip.
- **`frameRate`** is for EDLs, which don't record it. The interface asks. In code, leaving it out means a guess from the timecodes, and a note says which.

Commands, for the assistant and outside agents: `timeline.export`, `timeline.import`, `media.list`, `media.relink`, `media.describe`.

## How media is tracked

The project stores addresses and, for each file, its original name, size, length, frame rate, first timecode and reel. The timecode and reel are read from MOV and MP4 files; for a file behind an address, its server must answer range requests. Your storage keeps the bytes.

- **Proxies** are only for playback. Exports list and package the originals.
- **Matching** is by name, then by length, reel and timecode when names repeat. An address found inside an imported file is never fetched unless the project already uses it.
- **Offline files** keep their clips and cuts. `interchange.locate(files)` reconnects them by name, and `interchange.media.relink(from, to)` points clips at another file.
- **Packaging** fetches each original in the page, so the media server must allow it (CORS), and very large projects are better exported with `folder`.
