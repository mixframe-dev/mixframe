# Storage, projects and your backend

Every part is optional, and each is a set of callbacks or an address. Leave one out and its interface disappears.

```js
await Mixframe.create('#editor', {
  storage: {
    upload: async (file, { signal, progress, kind }) => ({ uri }),   // the address must keep working: projects store it
    import: async (uri) => ({ uri }),   // copy a model's temporary link; otherwise the page downloads and uploads it
    resolve: (uri) => signedUrl(uri),   // stored address to one the browser can open; synchronous
  },
  projects: { load, save, list, versions, loadVersion, remove },
  project: { id: 'p42', autosave: 2 },  // seconds of quiet, or false
  render: async ({ scene, options }, { progress, signal }) => ({ outputs: [{ uri }] }),
  media: async ({ task, media }) => ({ outputs: [{ uri }] }),
  jobs: { run: (request, context) => myQueue(request, context) },
  auth: { user: { id, name }, headers: () => ({ authorization: token() }), can: (permission) => true },
  usage: { allow: ({ type, estimate }) => true, record: (event) => {} },
  search: async ({ text, page, perPage }) => ({ items: [], total: 0 }),
  collaboration: { connect },
  log: (event) => {},
});
```

- **`save`** receives `{ id?, name, scene, version? }` and returns `{ id, version }`. Throw `{ code: 'conflict' }` when `version` is out of date; the person chooses which to keep. A new project is first saved by hand, then by itself. Unsaved work is also kept in the browser and offered back after a crash.
- **`render`** exports video elsewhere. The package comes with [a renderer for servers](./rendering.md); your own works too. Media must be uploaded first.
- **`media`** gets `transcode` for files the browser can't read and `proxy` for footage above 1080p or with whole frames more than about a second apart. Without this service the browser makes the copies. Playback uses the proxy; export on the device uses the original.
- **`can`** is asked about `command:clip.delete`, `provider:text-to-video` and so on. It only hides things. Enforce access on your server.
- **`collaboration.connect(projectId, { self, receive, people })`** returns `{ send, presence, close }`. Pass messages between everyone in the project, in the order each person sent them. Edits merge field by field, the newest write to a field wins, and undo only takes back your own.

`storage` and `projects` also accept `{ endpoint, headers }`. Storage: `POST` a multipart `file` and answer `{ uri }`. Projects: `GET` and `POST /`, `GET`, `PUT` and `DELETE /:id`, `GET /:id/versions`, `GET /:id/versions/:version`, with 409 for a conflict.

## The server package

It keeps keys off the page. The same provider, storage and project interfaces run on your server, and one call connects them:

```js
// server
import { createHandler, toNode } from '@mixframe/sdk/server';
const handler = createHandler({
  basePath: '/api/editor',
  authorize: async (request) => (await sessionOf(request)) ?? null, // required
  providers, storage: (user) => storageFor(user), projects: (user) => projectsFor(user),
  allow: (user, { estimate }) => user.credits > (estimate?.amount ?? 0) || 'Out of credits',
});
http.createServer(toNode(handler)); // or hand `handler` to anything that speaks Request and Response

// page
import Mixframe, { connectBackend } from '@mixframe/sdk';
await Mixframe.create('#editor', { ...(await connectBackend('/api/editor')) });
```

Quick jobs answer at once, long ones become polled jobs, and language models stream. Jobs live in memory; pass `jobs: { get, put }` when you run more than one server. Only `ProviderError` messages reach the page; other errors are logged on the server. If you sign people in with cookies, protect these routes against cross-site requests as you do your others. [`examples/server.ts`](../examples/server.ts) is a complete one.
