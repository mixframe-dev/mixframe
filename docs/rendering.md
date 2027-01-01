# Exporting and rendering

## On the page

Exports run in a corner while editing goes on, from the project as it was when you pressed Export. Several wait their turn in `editor.exports.items`.

```js
const { blobs } = await editor.export({ mimeType: 'video/mp4', targetHeight: 1080 });
```

| Type | |
| --- | --- |
| `video/mp4`, `video/webm` | |
| `image/gif` | Silent, 480 pixels wide and 12 frames a second unless you say otherwise |
| `audio/mpeg`, `audio/mp4`, `audio/wav` | The mix. `audioBitrate` for the first two |
| `image/png`, `image/jpeg`, `image/webp` | The frame at `time` |

`await engine.runtime.capabilities()` says what the browser at hand can play and make.

## Watermark

Words or a picture over every exported film and image. Nothing is built in; you say what it is when the editor starts:

```js
await Mixframe.create('#editor', { watermark: 'Made with Acme' });
await Mixframe.create('#editor', { watermark: { image: '/logo.png', position: 'center', size: 0.4, opacity: 0.5 } });
await Mixframe.create('#editor', { watermark: () => (user.plan === 'free' ? 'Made with Acme' : null) }); // asked at each export
```

| | |
| --- | --- |
| `text` or `image` | The words, or the address of a picture |
| `position` | `bottom-right` (default), the other corners, `top`, `bottom`, `center`, or `tile` for a pattern |
| `size`, `margin` | Shares of the picture: 0.18 is 18% of its width |
| `opacity`, `color`, `font` | `color` and `font` are for words |

On a server it comes from the command line or the environment, and requests can't change it:

```sh
npx @mixframe/sdk render project.json -o film.mp4 --watermark logo.png --watermark-position center --watermark-opacity 0.5
NLE_WATERMARK="Made with Acme" npx @mixframe/sdk render-server
NLE_WATERMARK='{"image":"logo.png","position":"tile"}' npx @mixframe/sdk render-server
```

`createRenderer({ watermark })` does the same in your own code, and `renderer.render({ scene, watermark: null })` leaves it out for one film. Someone who knows their way around a browser can switch off a watermark that is added there, so render on a server when it has to stay.

## On a server

The package can render without the editor open. It draws in Node itself when these packages are there, and no browser is needed:

```sh
npm install ./mixframe-sdk-0.37.0.tgz gl@10.0.0-rc.4 @napi-rs/canvas node-web-audio-api @mediabunny/server node-av linkedom
npx @mixframe/sdk render project.json -o film.mp4 --height 1080
npx @mixframe/sdk render template.json --values customers.csv -o out/film.mp4 --jobs 2
```

A `filename` column names the files. Relative media addresses are read from the project's folder, or from `--media`.

Without them it uses a headless Chrome: install `playwright-core` and Google Chrome (Chromium without H.264 only makes WebM). `createRenderer({ engine: 'node' })` or `'chrome'` decides it for you. Both make the same picture, within the small differences of text that any two machines have. Node draws in software. Chrome can use a graphics card with `gpu: true`, which is much faster for long films.

**The Export button.** Run the render server next to your app, and point the editor at it:

```sh
cp mixframe-sdk-0.37.0.tgz examples/render-server/
docker build -t nle-render examples/render-server
docker run -p 8787:8787 -e RENDER_TOKEN=a-long-secret -e RENDER_ORIGIN=https://app.example nle-render
```

```js
import Mixframe, { connectBackend } from '@mixframe/sdk';
await Mixframe.create('#editor', { ...(await connectBackend('https://render.example', { headers: { authorization: `Bearer ${token}` } })) });
```

Anyone who can open the page can read that token. For a public app, keep it on your server and let your own backend pass requests on:

```js
import { createHandler, createRenderer } from '@mixframe/sdk/server';

const renderer = await createRenderer({ concurrency: 2 });
const handler = createHandler({ basePath: '/api/editor', authorize, storage, render: renderer.run });
```

With `storage`, finished files go there and the page gets an address. Without it they travel back inside the answer, which only suits short films.

**In your own code:** `const file = await renderer.render({ scene, values, options: { targetHeight: 1080 } }, { signal, progress })`, then read `file.path` and call `file.remove()`.

**Media must be reachable** from the server: uploaded files, not ones that only exist in a browser. Addresses inside your network are refused, so a project can't read what it shouldn't. Name exceptions with `allowHosts`. Fonts that aren't part of the project come from the machine; the Dockerfile installs Liberation and Noto.

## In Node

The engine is the same one as in the browser, so anything that needs no window can run in a script:

```js
import { writeFile } from 'node:fs/promises';
import { builtinCommands, createSceneCommands } from '@mixframe/sdk/agent';
import { CreativeEngine } from '@mixframe/sdk/engine';
import { installNode } from '@mixframe/sdk/node';

installNode(); // once, before anything else
const engine = await CreativeEngine.init();
await engine.scene.createDesignFromImage('https://example.com/beach.jpg');
const commands = createSceneCommands(engine);
commands.register(builtinCommands());
await commands.run('image.crop', { x: 0, y: 0, width: 800, height: 800 });
const picture = await engine.block.export(engine.scene.getCurrentPage(), { mimeType: 'image/jpeg' });
await writeFile('square.jpg', Buffer.from(await picture.arrayBuffer()));
```

For scenes from strangers, say what they may reach: `installNode({ files: false, publicOnly: { except: [] } })`. Lottie animations need `installNode({ document: true })`. The render server does both by itself.

## Large exports in the browser

A film that would take more than about 256 MB goes to the browser's private folder on the disk while it is made, so its length is not limited by memory. To send every export straight to a place of the person's choice, set `exportTo`:

```js
await Mixframe.create('#editor', {
  exportTo: async (name) => {
    const file = await showSaveFilePicker({ suggestedName: name }).catch(() => null); // Chrome and Edge
    return file && { stream: await file.createWritable() };                           // null: they changed their mind
  },
});
```

The blob that `export` returns is then empty, as the film is already where it belongs. From the engine, `block.exportVideo(page, { to: stream })` does the same.
