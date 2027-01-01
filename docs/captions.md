# Captions and styled text

## Captions of the sound

The Captions row above the video tracks shows what the clips below it say. Switch it on or off for each sequence. Its times always come from the sound: cut, move, slip, slow down or mute a clip, and the words go with it.

Each file is listened to once. Every clip and every sequence that uses it shares the words, and they are saved with the project.

- **Correct** a caption by typing. The correction belongs to the words in the file, so it appears wherever they are used, and each word keeps its time.
- **Style** and **Animation** apply to the whole row: karaoke, one word at a time, words that come in as they are spoken.
- **Leave out of the captions** is in the right-click menu of a clip, for music with singing or a wild track.
- **Unlink** turns the row into ordinary captions with times of their own.
- **.srt** and **.vtt** save the captions of the sequence, corrected.

It needs a `speech-to-text` model: [Whisper on the person's computer](./speech.md#whisper), [a cloud service](./models.md#cloud-services-with-one-key) or your own function.

```js
await Mixframe.create('#editor', {
  transcription: {
    browser: true,          // Whisper on the person's computer
    background: true,       // listen to every file as it arrives
  },
});
```

| `background` | |
| --- | --- |
| left out | A file is listened to when captions are shown |
| `true` | Every file in the project, while nothing plays. **Downloads Whisper without asking** |
| `'downloaded'` | The same, once this browser has the model. Never starts a download |
| `{ provider, used, language }` | With one provider of yours; `used: true` keeps to files that are on a timeline |

Models that cost money for each run (`metered: true`, as all cloud services are) are used in the background only when `provider` names them.

```js
const { spoken } = editor.edits;
const track = spoken.show(true, { style: 'karaoke' });      // the current sequence
editor.edits.captions.animate('words', track);              // CAPTION_MOTIONS lists the animations
spoken.words(uri);                                          // [{ text, start, end }] of a file, corrected
spoken.put(uri, { words, language: 'en' });                 // words you already have
spoken.fix(uri, { 12: 'Zyphra' });                          // the thirteenth word
spoken.cues();                                              // the captions, whether shown or not
```

## Captions with their own times

These sit on a track you can move and trim freely.

- Return `data.words` as `[{ text, start, end }]` from a model for word highlighting. With only `data.segments`, words are spread evenly over each line.
- **Open a subtitle file** reads `.srt` and `.vtt`, including word times in `.vtt`.
- In the list, Enter splits a caption and Backspace at its start joins it to the one before. Corrected words keep their times.

```js
const { captions } = editor.edits;

await editor.generator.caption({ style: 'karaoke' });
const { track, clips } = captions.add([{ start: 0, end: 2, text: 'Hello there', words: [{ text: 'Hello', start: 0, end: 0.5 }, { text: 'there', start: 0.6, end: 1 }] }]);
captions.regroup(track, { words: 3 });               // shorter captions, same timing
captions.style('punch', track);                      // captions.styles() lists them
captions.match(clips[0]);                            // everything looks like this one, and sits where it sits
captions.write(track, 'vtt', true);                  // a file, with word times
```

Add a look with `captions.addStyle({ id, label, color, values, animation })`. `values` are text properties such as `text/fontSize`, `text/highlight/mode` (`Word`, `Spoken`, `Reveal`), `text/highlight/color`, `text/highlight/box` and `stroke/width`, sized for a frame whose short side is 1080.

## Text along a curve, and warped

**Curve and warp** in the inspector sets text along a circle, an arch, a wave or a line you draw, and has 15 warps. Double-click to type as before.

```js
editor.edits.figures.curve(text, 'Circle');                 // or 'Arch', 'Smile', 'Wave', 'Rise', null
block.setTextOnPath(text, 'M 0 200 Q 400 0 800 200');       // in the pixels of its box
block.setTextOnPathOffset(text, 0.25);                      // can be keyframed
block.setEnum(text, 'text/warpStyle', 'Flag');
block.setFloat(text, 'text/warpBend', 0.5);                 // -1 to 1, can be keyframed
```

## Styling part of a text

Select letters while typing on the canvas, and the inspector styles those alone. In code, most text calls take a range:

```js
const { block } = editor.engine;
block.setTextColor(text, red, 4, 8);
block.setTextFontWeight(text, 'heavy', 4, 8);
block.setTextFontSize(text, 200, {}, 4, 8);
block.toggleTextDecorationUnderline(text, 4, 8);
block.setTextCase(text, 'Uppercase', 4, 8);
block.setTextListStyle(text, 'Unordered', 0);        // a paragraph
```

Styles stay with their letters when the text changes. **Shrink to fit its box** (`text/automaticFontSizeEnabled`) makes long text smaller instead of letting it run over. **Add a font…** in the font list takes `.ttf`, `.otf`, `.woff` and `.woff2`.
