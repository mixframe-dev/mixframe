# Agent development handbook

Use this guide when implementing a change or designing an operation for the in-product agent. The same discipline applies to both. Start with an observable user edit, identify who owns its data and define what counts as success before changing code.

## Find the right place to work

| Task | Start here | Verify |
| --- | --- | --- |
| Add a saved property | [Schema](../src/scene/document/schema.ts), [serialization](../src/scene/document/serialize.ts) and evaluator | Old fixture, missing value, explicit value, save and reopen |
| Add an editing operation | [Commands](../src/scene/commands.ts) and [command runner](../src/core/commands.ts) | Valid, invalid, locked, undo and redo |
| Expose an operation to agents | [Tool discovery](../src/scene/agent/tools.ts) and [API generator](../scripts/agent-api.mjs) | Assistant and MCP visibility plus direct invocation |
| Add a panel or gesture | [Feature interface](../src/editor/feature.ts) and nearest existing feature | Selection changes, focus, keyboard, touch, cleanup |
| Change a rendered result | [Runtime](../src/render/runtime.ts), visual backend or sound graph | Preview, still or audio, export and clean Node process |
| Add an application | [Products](../src/products), [build](../scripts/build.mjs) and package exports | Isolated import, suite launcher, project association and distribution |

### Before editing

Read [the architecture rules](architecture.md) and the relevant public SDK guide. Record the revision and inspect local changes. Trace one comparable operation from UI to document, renderer and test. Identify what already exists and list which behavior must remain unchanged.

### While implementing

Keep document edits in commands. Use actions for opening panels or requesting a file. Let the host supply storage and credentials. Do not edit generated method lists by hand. If a new public method should appear there, check the generator's class list and exclusions, run the generator and inspect the diff.

Give commands a stable ID, a short purpose, input types and units, preconditions and a result that names the affected objects. Validate finite numbers, bounds, target existence and locks before mutation. An operation with an external side effect must explain what undo can reverse.

<!-- page -->

## Worked assignment · a picture-locked cue

**Proposed work, not a shipped command.** Add a picture anchor to an existing musical cue once score data exists. Keep the existing note velocities, instrument, duration and all other cue positions unchanged. Exclude new synthesis, snapping UI and automatic tempo solving.

**Fixture.** Use a 24 fps scene with a 48 kHz output. Place two cues at quarter-note offset 20 from the origin at 120 BPM. Give the first a frame anchor at index 240. Leave the second beat-locked. Change tempo to 100 BPM.

| Check | Expected observation |
| --- | --- |
| Placement | First cue stays at sample 480,000. Second moves to 576,000. |
| Agent operation | Reports the changed cue ID, anchor mode and frame. A repeated identical request leaves the saved value unchanged. |
| Undo and redo | Undo the tempo edit once to restore both positions. Undo the anchor separately. Redo both and check the saved data. |
| Invalid input | Missing cue, locked target or negative frame fails without creating a history step. |
| Reopen and render | Browser and Node agree on scheduled sample positions. Verify with an impulse fixture independent of instrument attack. |

### Checks to run in the repository

Run from the root after installing the locked dependencies. Start with the relevant tests and expand according to the changed surface.

```sh
npm test -- test/unit/architecture.test.ts test/unit/commands.test.ts
npm test
npm run build
```

For editor changes run `npm run test:browser` and the appropriate WebKit checks. For runtime changes run `npm run test:node` and `npm run test:render` after building, then add a focused audio fixture when changing sound. The image suite alone cannot establish timing. For guide changes run `npx vitepress build docs`.

### Handoff

Report the baseline, changed files, public behavior, migration implications, commands run and precise results. Identify checks skipped and why. Include a reproduction path for failures. Keep scope decisions and unresolved questions separate from verified observations.

---

[Implementation roadmap](platform-roadmap.md)
