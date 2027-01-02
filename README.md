# Mixframe

A video and motion graphics editor you embed in a web page. It has a timeline, keyframes with an editable curve view, masks, effects, transitions and MP4 export, and it all runs in the browser. Everything the interface does goes through an API your code can call too.

- **Plain JavaScript, a web component or Vue 3.** No framework needed.
- **Built like an editing suite.** Ripple, roll, slip, slide and speed ramps; color correction with LUTs, curves, wheels and scopes; nested sequences, motion blur and text animators; a mixer with automatic dialogue ducking; masks you can draw, track and hand to a video model.
- **Templates.** Leave parts of a film open and lock the rest. People fill them in through a form, or [a spreadsheet makes one video per row](./docs/templates.md).
- **Perspective.** Pin a clip's corners to a surface in a shot, or tilt it in 3D.
- **Captions.** A row above the video that follows the sound through every cut. Whisper can write them down on the person's own computer. Styles and animations, `.srt` and `.vtt`, and [words that light up as they are spoken](./docs/captions.md).
- **Works with other editors.** Timelines go to and come from Premiere, Resolve and more as OTIO, Final Cut Pro 7 XML or EDL, [with their media](./docs/interchange.md).
- **No backend required.** Editing, playback and export happen on the page. When you want one, [a renderer for servers](./docs/rendering.md) comes along. You decide where files and projects live.
- **Yours to change.** Replace or extend any region, down to a single clip or card, and restyle it with CSS variables.
- **AI services in one line.** Point it at any API shaped like OpenAI's: `openai: '/api/ai'`. [The backend is five lines too](./docs/models.md).
- **Voices.** A library of 27, voices people add, new lines in the voice of a clip and changed words, right on the timeline. [Speech can run on the person's own computer](./docs/speech.md).
- **Any model, from any vendor.** Image, video, voice, music and language models plug in as functions or addresses. The editor draws the forms, tracks the jobs and puts the results on the timeline.
- **Agents welcome.** A built-in assistant and a Model Context Protocol server share the same tools, and each request is one undo step.

## Install

```sh
npm install @mixframe/sdk            # from a registry
npm install ./mixframe-sdk-0.37.0.tgz # from a tarball
```

## Use it

The element you give it decides the size.

```js
import Mixframe from '@mixframe/sdk';

const editor = await Mixframe.create('#editor', { theme: 'dark' });
await editor.addDefaultAssetSources();
await editor.createVideoScene({ width: 1920, height: 1080 });
```

**Web component**

```html
<mixframe-editor theme="dark" style="height: 100vh"></mixframe-editor>
<script type="module">
  import '@mixframe/sdk/element';
  const editor = await document.querySelector('mixframe-editor').ready;
</script>
```

**Vue**

```vue
<script setup>
import Editor from '@mixframe/sdk/vue';
async function ready(editor) {
  await editor.addDefaultAssetSources();
  await editor.createVideoScene();
}
</script>
<template>
  <Editor style="height: 100vh" :config="{ theme: 'dark' }" @ready="ready">
    <template #timeline-track-header="{ data }">{{ data.name }}</template>
  </Editor>
</template>
```

**No bundler:** serve `dist/mixframe.standalone.js` and import it from a module script. It contains every dependency. Keep `mixframe.models.js` beside it if you connect AI models; it is loaded on first use.

**Without the interface:** `import { CreativeEngine } from '@mixframe/sdk/engine'`, then `document.body.append(engine.createCanvas())`.

## Connect models

```js
await Mixframe.create('#editor', {
  providers: {
    'text-to-image': { id: 'mine', run: async ({ prompt }, { signal }) => ({ outputs: [{ blob: await makeImage(prompt, signal) }] }) },
    'text-to-video': { id: 'video', endpoint: '/api/ai/run' },
    llm: { id: 'assistant', endpoint: '/api/ai/run' },
  },
});
```

Or let people bring one key: `connections: true` adds a window where they connect OpenAI, Anthropic, Google Gemini, Hugging Face, OpenRouter or a LiteLLM gateway and pick their models. Which come first is [one JSON file](./docs/models.md#which-models-come-first). For captions and voices that run on the person's computer, add `transcription: { browser: true }` and `speech: { browser: true }`.

The same models work without the editor, in other apps and on servers: `import { createInference } from '@mixframe/sdk/inference'`. [How](./docs/inference.md).

Types with nothing connected stay hidden. [All 37 model types, the provider format and the endpoint protocol](./docs/models.md).

## Connect your storage and projects

```js
await Mixframe.create('#editor', {
  storage: { upload: async (file, { progress }) => ({ uri: await uploadToMyBucket(file, progress) }) },
  projects: { load, save, list },
  project: { id: 'p42' },
});
```

No backend yet? `places: { browser: true, folder: true, s3: { sign: '/api/s3' } }` keeps whole projects, media included, in the browser, in a folder on the computer or in your bucket, and opens on a launch screen: [docs/projects.md](docs/projects.md). That adds autosave, conflict handling and crash recovery. Without `storage`, files are held in memory and are gone after a reload. Films that are hard to cut, because their whole frames are seconds apart or the picture is over 1080 lines, get a light copy made in the browser with Mediabunny while nothing plays: 720 lines and two whole frames a second. The preview uses it for the picture; sound and exports come from the original. The View menu switches between them, and `lightCopies: false` turns it off. With a `media` service, that makes the copies instead. Media on another domain needs CORS headers, and range requests for long video: from a server without them, each file is fetched whole, once. [Everything you can connect, live collaboration included, and the optional server package](./docs/backend.md).

To handle saving and exporting yourself, use `callbacks: { onSave, onLoad, onExport, onUpload }`. "Save with media inside" writes one file that includes the media.

## The guides

|                                                                                          |                                                                   |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [Getting started](./docs/start.md)                                                       | Install, embed, keep the work, browsers and phones                |
| [The image editor](./docs/image.md)                                                      | Pictures and designs, Photoshop files                             |
| [Several editors in one](./docs/suite.md)                                                | A front page to choose from: `use: ['image', 'video']`            |
| [Look, slots and panels](./docs/theming.md)                                              | Themes, slots, your own panels, media library, fonts              |
| [What the interface shows](./docs/interface.md)                                          | Simple, Standard and Pro, and a switch for every feature          |
| [The document and its API](./docs/document.md)                                           | Blocks, keyframes, undo, commands                                 |
| [Editing](./docs/editing.md)                                                             | Timeline, color, motion, sound and masks                          |
| [Models](./docs/models.md), [assistant](./docs/assistant.md), [speech](./docs/speech.md) | Any AI service, or on the person's computer                       |
| [Storage and projects](./docs/backend.md)                                                | Your bucket, your database, live collaboration                    |
| [Exporting and rendering](./docs/rendering.md)                                           | On the page, on a server, in Node                                 |
| [Commands and plugins](./docs/plugins.md)                                                | Effects, importers, tools for agents                              |
| [A website for it](./docs/hosting.md)                                                    | The product, the app, the SDK and these guides on any static host |

## Building Mixframe

Read the [product vision](docs/vision.md) and [application portfolio](docs/portfolio.md) for the direction of the suite. The [architecture audit](docs/platform-audit.md) describes the current implementation. The [target architecture](docs/platform-design.md), [integration experiments](docs/integration-strategy.md) and [roadmap](docs/platform-roadmap.md) cover proposed work. Use the [development handbook](docs/agent-handbook.md) to plan and verify a change.

## Develop

```sh
npm install
npm run dev            # demo at http://localhost:5173
npm test               # tests without a browser
npm run lint           # code style and formatting; `npm run format` fixes it
npm run test:browser   # drives the editors in Chrome; needs ffprobe
npm run test:robot     # uses the demo at random and checks timeline, player and selection after every action
npm run test:webkit    # the same demo in WebKit, on Linux with webkit2gtk-driver
npm run test:render    # the renderer for servers, after a build
npm run test:node      # the same pictures in Node as in Chrome, after a build
npm run build          # dist/
npm run build:demo     # demo-dist/, the demo for a static host; with DOCS_SITE=true the website and these guides too
npm run build:site     # demo-dist/, the website and these guides, whatever the settings say
npm run dev:docs       # the website and the guides, while you write
npm run pack:tarball   # dist/ and artifacts/mixframe-sdk-<version>.tgz
npm run release        # typecheck, test, build, pack; publishes only if NPM_TOKEN is set
```

The demo opens with the film *Sprite Fright*, (CC) Blender Foundation | [studio.blender.org](https://studio.blender.org/films/sprite-fright/), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), cut into five reels but not encoded again. Light copies of the reels are there to cut with. Half a minute of it comes with the repository. The whole film is too big for that: put it back with `node scripts/cut-film.mjs <the film as WebM>`.

The demo can speak on computers that can run the model. To try other services, point it at any API shaped like OpenAI's:

```sh
AI_BASE_URL=https://api.example.com/v1 AI_API_KEY=… AI_MODELS='{"chat":"my-llm","image":"my-image-model"}' npm run dev
```

The source is layers with features on top: see [how it is put together](./docs/architecture.md).

## The app

`app/` is the same editor as an app for Mac, Windows, Linux, iPad and iPhone, with projects and footage on the disk. [How it works and how to build it](./docs/desktop.md).

## License

[FSL-1.1-MIT](./LICENSE), © 2026 Mixframe. The source is open to read, use and change for any purpose except a competing one, and every version becomes MIT two years after it came out. If you want to offer something the license rules out, [talk to us](https://mixframe.dev). The packages it builds on keep their own licenses: see the [third-party notices](./THIRD_PARTY_NOTICES.md).
