# Speech and voices

Any speech model works: [a cloud service](./models.md#cloud-services-with-one-key), one behind [an API shaped like OpenAI's](./models.md), your own function, or one that runs on the person's computer. Two of those come with the editor: Whisper writes down what is said, and ZONOS3-Mini speaks.

## Whisper

```js
await Mixframe.create('#editor', { transcription: { browser: true } });
```

[Whisper](https://github.com/openai/whisper) runs in the page through [Transformers.js](https://github.com/huggingface/transformers.js) and ONNX Runtime, and gives a time for every word. Recordings don't leave the computer. It uses the graphics processor if there is a usable one, and the processor otherwise. The model is downloaded when someone first uses it, after they agree.

| `model` | Download with a graphics processor | Without |
| --- | --- | --- |
| `tiny` | 120 MB | 41 MB |
| `base` | 206 MB | 77 MB, the default |
| `small` | 586 MB, the default | 249 MB |
| `turbo` | 759 MB | 1.1 GB |

```js
transcription: {
  browser: {
    model: 'base',                                   // or any Whisper on Hugging Face exported for word times
    language: 'en',                                  // left out, it is worked out for each recording
    preload: 'downloaded',                           // `true` also downloads it, without asking
    models: 'https://files.example.com/whisper/',    // your copy of the models
    runtime: 'https://files.example.com/onnx/',      // your copy of ONNX Runtime's `dist` folder
  },
  background: 'downloaded',                          // see captions.md
}
```

By default the models come from Hugging Face and ONNX Runtime from jsDelivr. Host copies for a product. A content security policy has to allow both addresses in `connect-src`, the runtime in `script-src` together with `'wasm-unsafe-eval'`, and `blob:` in `worker-src`. On a [cross-origin isolated](https://developer.mozilla.org/docs/Web/API/Window/crossOriginIsolated) page it uses several processor cores.

## Speaking on the person's computer

```js
await Mixframe.create('#editor', { speech: { browser: true } });
```

This offers [ZONOS3-Mini](https://github.com/Zyphra/ZONOS3-Mini) by Zyphra, in 43 languages. Text and recordings don't leave the page. The engine comes with the editor and loads when someone uses it. It appears only when the browser has WebGPU, the graphics processor and memory are large enough, and the model files can be reached.

| What | Downloaded the first time |
| --- | --- |
| Speaking, in a library voice or a copied one | About 1 GB |
| Changing words in a recording | About 3.4 GB more |

Unless `preload` says otherwise, people are asked before either. The browser keeps the files. The sizes are Zyphra's.

```js
speech: { browser: {
  models: 'https://files.example.com/zonos3-mini/',  // your copy of the `web/` folder of Zyphra/ZONOS3-Mini
  copying: 'reference',                              // follow a recording more closely, for about 2.8 GB more
  editing: false,                                    // leave out changing words
  preload: true,                                     // have it ready before it is used, see below
} }
```

### Ready before it is used

The first line someone asks for is slow: the model has to be downloaded, loaded onto the graphics processor, and have its programs built for it. `preload` does all three in the background after the editor opens, and waits while something plays.

| `preload` | |
| --- | --- |
| `true` | Everything on offer. Downloads what is missing, up to about 4.4 GB, **without asking** |
| `['speaking']`, `['speaking', 'copying']`, … | Only these parts: `speaking`, `copying` a voice, `editing` words |
| `'downloaded'` | Only what this browser already has. Never starts a download |
| left out | Nothing is prepared; people are asked before the first download |

A line asked for in the meantime waits for that part and shows how far it is. Nothing is downloaded for people who have their browser saving data. A prepared model takes up graphics memory for as long as the page is open, so list only the parts people will use.

From code, whenever it suits you, such as when someone opens a project with dialogue:

```js
await editor.providers.warm('text-to-speech');   // and 'speech-edit'
```

Any provider can have this: give it a `warm({ signal, progress })`.

The default address is Zyphra's own on Hugging Face. Host a copy for a product: it stays the version you tested. A page with a content security policy has to allow that address in `connect-src`, and `blob:` in `worker-src`.

To run the same model on a server instead, start Zyphra's server and point at it:

```js
openai: { baseURL: 'https://speech.example.com/v1', models: {
  speech: { model: 'zonos3', format: 'wav', clone: { field: 'speaker_audio_base64' }, params: { speaker_mode: 'embedding' } },
  speechEdit: { model: 'zonos3', path: 'https://speech.example.com/v2/edit' },
} }
```

## On the timeline

Right-click a clip with speech:

- **New line in this voice** copies the voice of the selected clips and speaks what you write, at the playhead, after the clip, or over it with the old line muted. It lands on an ADR track, as loud as the original. For a clip longer than 30 seconds it listens to the part between In and Out, or else around the playhead.
- **Change the words** starts from what the captions say, or from a transcription, and replaces only the words that differ. One undo brings the old recording back.

In the Captions panel, the speaker button reads every caption at its own time.

```js
await editor.commands.run('dialogue.say', { clips: [clip], text: 'We leave at dawn.', where: 'over' });
await editor.commands.run('dialogue.edit', { clip, original: 'We leave tomorrow', text: 'We leave tonight' });
await editor.commands.run('captions.read', { voice: 'imogen' });
```

## Voices

The library has 27 voices in 10 languages. Any model with `clones: true` can use them, because their recordings come along. People add their own from a file, the microphone or a clip.

```js
voices: { store: myVoiceStore, library: true, cloning: true }
```

Without a `store`, voices stay in the browser. A store has `list()`, `save(voice)` and `remove(id)`; a voice is `{ id, name, language, createdAt, sample }`, with `sample` a WAV file.

## Consent

Copying a voice needs a yes from the person speaking. The editor asks once per project, and once for each saved voice. The assistant and other code can't skip it. `cloning: false` removes all of it. Check the law where your customers are, and say when a voice is made.
