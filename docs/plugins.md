# Commands and plugins

## Commands

Everything the editor can do by name, with checked inputs. Buttons, plugins, the assistant and outside agents share them, and Cmd or Ctrl+K searches them.

```js
const title = await editor.commands.run('clip.text', { text: 'Hello', start: 1 });
await editor.commands.run('clip.animate', { clip: title, slot: 'in', animation: 'fade' });
editor.commands.register({ id: 'brand.end-card', title: 'Add the end card', params: { seconds: { type: 'number', default: 3 } }, run: ({ seconds }, { engine, edits }) => { /* … */ } });
editor.commands.list(); // ids, inputs, and whether each can run now
```

One run is one undo step.

## Plugins

```js
import { definePlugin } from '@mixframe/sdk';
const plugin = definePlugin({
  name: 'brand', version: '1.0.0', permissions: ['effects', 'commands', 'ui'],
  settings: { color: { type: 'string', title: 'Color', default: '#f60' } },
  setup({ effects, commands, ui, settings, onDispose }) { /* register things */ },
});
await editor.addPlugin(plugin);     // or plugins: [plugin] in the configuration
await editor.removePlugin('brand'); // takes everything it registered with it
```

| Permission | Gives |
| --- | --- |
| `document` | `engine`, the whole document API |
| `commands` | `commands.register`, `commands.run` |
| `providers` | `providers.register`, `providers.defineType` |
| `effects` | `effects.effect`, `effects.transition`, `effects.animation` |
| `assets` | `assets.source(source, entry?)`, a library shelf |
| `files` | `files.importer`, `files.exporter` |
| `ui` | `component`, `panel`, `insert`, `slot`, `shortcut`, `styles`, `notify`, `open` |
| `agent` | `agent.tool`, for the assistant and outside agents |

Using something undeclared throws. **This is not a sandbox**: a plugin is ordinary code on your page, so only load ones you trust.

**Effects** are a GLSL ES 3.00 function body that returns a color. `source(uv)` reads the picture, each property is a uniform with its own name, and `time` and `resolution` are there too. Colors are premultiplied by alpha. Number and color properties can be keyframed and get controls in the inspector. A shader that doesn't compile fails when you register it. For an effect that depends on the clip's own edges, `inClip(uv)` gives the place inside the clip from 0 to 1, whatever its position and rotation, and `clipSize` its size in page pixels.

**Transitions and animations** are functions from progress to position, scale, opacity and so on, called for every frame:

```js
// Or a shader that reads both clips.
effects.transition({ id: 'melt', label: 'Melt', properties: { softness: 0.2 }, glsl: 'return mix(after(uv), before(uv), smoothstep(progress - softness, progress, uv.y));' });
effects.transition({ id: 'drop', label: 'Drop', frame: ({ role, progress, height }) => (role === 'in' ? { y: (progress - 1) * height } : {}) });
effects.animation({ id: 'hop', label: 'Hop', properties: { height: 0.2 }, frame: ({ progress, height, values }) => ({ y: -Math.sin(progress * Math.PI) * height * values.height }) });
```

A project that uses a plugin still opens without it: the effect stays in the file and doesn't draw. [`examples/plugin.ts`](../examples/plugin.ts) is a starting point.

# Outside agents

The package includes a Model Context Protocol server, so an agent that speaks it can edit with the same tools as the assistant.

```sh
npx @mixframe/sdk mcp ./scene.json   # work on a scene file; no pictures, and text sizes are estimates
npx @mixframe/sdk mcp --live         # work in an editor open in a browser on this computer
```

`--live` prints an address and a one-time token. The page has to opt in:

```js
import { agentBridge } from '@mixframe/sdk';
await editor.addPlugin(agentBridge({ url, token, confirm: (tool, input) => window.confirm(`Allow: ${input.note ?? tool}?`) }));
```

It listens on this computer only and needs the token for every request.
