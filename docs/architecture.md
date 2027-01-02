# How it is put together

For a source-level walkthrough, see the [architecture audit](platform-audit.md). For proposed changes, start with the [product vision](vision.md) and [target architecture](platform-design.md).

One platform, with an editor for each kind of work on top. The video editor is the first, an image editor the second. Both are lists of the same features. `products/suite` puts several of them behind one front page; `products/suite/apps.ts` is the list of all there are, and adding a line there brings a new one to every suite and to the app.

## Layers

Each folder in `src/` may only use the ones named beside it. `test/unit/architecture.test.ts` checks this.

| Folder | What it is | May use |
| --- | --- | --- |
| `core` | Documents with undo, commands, errors, requests, schemas, zip and xml | nothing |
| `media` | Reading and writing sound, video and animation files | `core` |
| `ai` | Model types, providers, services, the agent, speech, voices | `core`, `media` |
| `storage` | Projects and where they are kept | `core` |
| `scene` | The document of a scene, its API, and every edit to it | `core`, `media`, `ai`, `storage` |
| `render` | Pictures and sound from a scene | `core`, `media`, `scene` |
| `engine` | A scene and its renderer in one object | `core`, `media`, `scene`, `render` |
| `editor` | The window: panels, bars, controls, themes, shortcuts, plugins | all of the above |
| `features` | One folder for each thing an editor can do | all of the above |
| `products` | Editors: a list of features, and where they are | all of the above |
| `node` | What Node needs in place of a browser | nothing |
| `server` | Exports, storage and models behind your own server, and the command line | up to `engine` |

Everything up to `engine` runs without a window, in a browser and in Node. Only `editor`, `features` and `products` need a page.

## Features

A feature is an object. Everything in it is optional.

```ts
export const masksFeature: EditorFeature = {
  id: 'masks',
  styles,                       // for its own elements
  services: { … },              // things it adds to the editor, such as `editor.dialogue`
  regions: { windows: … },      // components for places in the window
  tools: [ … ],                 // pointer tools
  controls: { … },              // controls that panels use by name
  opens: [ … ],                 // files it opens when they are dropped
  cards: { … },                 // how its things look in the library
  needs: { … },                 // what must be connected before it shows
  setup(sdk) { … },             // actions, bars, panels, shortcuts
  start(sdk) { … },             // once the editor is on the page
  stock(sdk) { … },             // fills the library
};
```

The window in `editor/shell` names no feature. It has places: the picture, what is beside and under it, the timeline, the mixer, windows and a few more (`Region` in `editor/feature.ts`). A place that no feature fills isn't there, which is why the image editor has no timeline.

## Products

```ts
export class ImageEditor extends Mixframe {
  static override readonly product = { id: 'image', features: imageFeatures, arrange: arrangeImageEditor };
}
```

To make another editor, list the features it needs, write those that don't exist yet, and say where things are in `arrange`. Give it an entry file, a line in `scripts/build.mjs` and one in `exports` of `package.json`.

## Commands and actions

A command changes the document. It has a name, typed inputs and a description, works without a window, and is one undo step: buttons, shortcuts, plugins, the assistant and outside agents all use the same ones. They are in `scene`. An action does something in the window, such as opening a panel or saving a file, and hosts can replace it. `editor.actions.run(id)` finds either.

Put anything that changes the document in a command, so that it also works on a server.

## With and without time

`scene.create()` makes a scene with a timeline, `scene.createDesign()` one without. In the second kind everything is there all the time, new things go straight on the page instead of on a track, and controls for keyframes, frame rate and volume stay away.

## Where browsers and Node differ

The library is written against web standards. `node/` provides the ones that Node lacks, and nothing else in the library knows about it. `npm run test:node` draws 125 scenes in both and compares them.
