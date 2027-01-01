# Getting started

Mixframe is a video editor and an image editor that you put inside a web page. It runs in the browser: editing, playback and export need no server. You need a package manager and a page; no framework.

## Install

```sh
npm install @mixframe/sdk            # from a registry
npm install ./mixframe-sdk-0.37.0.tgz # from a tarball
```

## Put it on a page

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

For pictures instead of films, import [the image editor](./image.md). To offer both, use [a suite](./suite.md).

## Keep the work

By default files live in memory and are gone after a reload. One setting changes that:

```js
await Mixframe.create('#editor', { places: { browser: true, folder: true } });
```

People then get a launch screen, their projects are saved as they work, and they come back to them later, from the browser's own storage or a folder on their computer. [Your own bucket or database](./backend.md) works too.

## Choose how much to show

```js
await Mixframe.create('#editor', { ui: { preset: 'minimal' } });
```

`minimal`, `default` and `advanced` are Simple, Standard and Pro. [Every feature has its own switch](./interface.md) as well.

## Phones

When the editor has less than 720 pixels of width, tools move to the bottom, panels open as sheets and controls grow for fingers. Tap a clip to select it, then drag it; pinch the timeline to zoom. The page needs `<meta name="viewport" content="width=device-width, initial-scale=1">`.

## Browsers

It needs WebCodecs and WebGL 2, so current versions of Chrome, Edge, Safari and Firefox. The full test suite runs in Chrome. A smaller one runs in WebKit, the engine of Safari, on Linux. Safari on a Mac or iPhone and Firefox have not been tested. `await editor.engine.runtime.capabilities()` says what the browser at hand can play and make. Where the browser has no AAC encoder, a WebAssembly one loads the first time you export an MP4 with sound. Import the package on the client: with server rendering, use a client-only component or a dynamic `import()`.

## Where to go next

- [Make it look like your product](./theming.md)
- [Connect AI models](./models.md), or [run them without the editor](./inference.md)
- [Work with the document from code](./document.md)
- [Render on a server](./rendering.md)
