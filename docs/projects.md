# Projects, places and the launch screen

By default the editor opens on whatever you give it and keeps nothing. Media then lives in memory: large files are read from the disk piece by piece, but a reload forgets which ones they were. Name the places where people may keep their projects and it does the rest: a launch screen, saving as they work, and the same project again after a reload.

```js
await Mixframe.create('#editor', {
  places: {
    browser: true,                  // this browser, media included
    folder: true,                   // a folder on the computer
    s3: { sign: '/api/s3' },        // your bucket: S3, R2, B2, MinIO…
    own: [myPlace],                 // anything else
  },
  launch: {
    title: 'My editor',
    starters: [{ id: 'demo', name: 'Demo', about: 'One line', thumbUri, open: (editor) => build(editor) }],
    interfaces: true,               // offer Simple, Standard and Pro
  },
});
```

Don't call `createVideoScene` afterwards; `editor.home.active` tells whether the launch screen is in charge. `launch: false` leaves it out, and so does `project: { id }`, which opens that project from `projects`.

## Where each place works

A place shows only when you list it *and* it works on the page.

| Place | Works in | Kept as |
|---|---|---|
| `browser` | Every current browser, unless storage is blocked | IndexedDB, on that device only. The browser asks for lasting storage, but clearing its data, or a private window, removes everything |
| `folder` | Chrome and Edge on computers, on your own page rather than inside another site's frame | One folder for each project: `project.json`, `picture.jpg` and `media/`. The browser may ask for permission again on a later visit |
| `s3` | Everywhere, once your route signs requests | `index/<id>.json` and `projects/<id>/…`, under a folder for each person |

- **New project** asks for a name, where to save it and the frame before anything is made, and keeps the project at once. Looking at an example keeps nothing until its first edit.
- Films or a project file dropped on the launch screen start a project with them in it.
- The first example fills the screen until there is a project (`thumbUri`, best at 1600 pixels wide or more); after that it moves below the recent ones.
- From code: `editor.home.begin(undefined, { name, width, height, frameRate })`, `editor.home.rename(shelf, project, name)`.
- Media is copied in and named `project:<file>` in the scene, so **Project, Copy to…** can move a project from one place to another.
- Two windows on one project don't overwrite each other: the second is asked which version to keep.
- After a reload the same project opens. After **All projects**, a reload stays on the launch screen.

## The bucket

Keys never reach the page. It asks your route for signed addresses, and talks to the bucket with those:

```js
import { s3Signer, toNode } from '@mixframe/sdk/server';
const sign = s3Signer({
  bucket: 'films', region: 'eu-central-1',            // or endpoint: 'https://<account>.r2.cloudflarestorage.com', region: 'auto'
  accessKeyId, secretAccessKey,
  authorize: async (request) => (await userOf(request))?.id ?? null,   // the folder this person's projects live in
});
app.post('/api/s3', toNode(sign));
```

It signs nothing but the editor's own files, inside that person's folder. The bucket has to allow your page (CORS): methods `GET`, `PUT` and `DELETE`, header `content-type`, and `Content-Range` exposed. Addresses to read media work for 12 hours; set `expires` for longer sessions. One file can be up to 5 GB, the limit of a single upload, and a person can have up to 1000 projects.

## In the app

The [app](./desktop.md) has a place of its own, made with the same interface. It leaves footage where it is and keeps its path; only what was recorded or generated is stored with the project.

## A place of your own

Give `own` an object with `id`, `label`, `available`, `list`, `load`, `save`, `remove`, `reserve`, `put` and `url`. The types and the three built-in ones, `browserPlace`, `folderPlace` and `s3Place`, are exported. If you already have `storage` and `projects` callbacks, [keep using them](./backend.md).

Two more are for places on the same computer. `link(file)` answers with the lasting address of a file that needs no copy, and `resolve(address)` turns that into one the page can open.
