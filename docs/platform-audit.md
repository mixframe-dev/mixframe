# Current architecture audit

**Baseline** · [Mixframe 0.37.0 at 824b900](https://github.com/mixframe-dev/mixframe/tree/824b900f7317e56cef71ad2aabec29cea673caaf). This source review describes the paths that matter for the next editors. It does not certify renderer parity, third-party integrations or device performance. For the dependency rules, see [How it is put together](architecture.md).

## Follow an edit through the code

1. **Choose a product.** [apps.ts](../src/products/suite/apps.ts) holds the built-in IDs and loaders. [Suite](../src/products/suite/index.ts) loads the selected editor. The [image product](../src/products/image/index.ts) selects features, layout, keys and a blank design. Product identity matters to project discovery.
2. **Create the scene.** In [SceneAPI](../src/scene/api/scene.ts), createDesign builds on create. The [schema](../src/scene/document/schema.ts) defines Video and Design modes. Pages and pictures can share a timeless scene. A workspace change alone need not migrate the document.
3. **Apply an edit.** [Scene commands](../src/scene/commands.ts) supply the editing vocabulary. The [command runner](../src/core/commands.ts) checks parameters and availability, marks the document and handles undo. [sceneDocument](../src/scene/scene-document.ts) connects history and serialization to project storage.
4. **Evaluate and render.** The [evaluator](../src/scene/document/evaluator.ts) reads the scene. [compile](../src/render/compile.ts) translates media needs into a Miraiclip project and registers a root visual clip. [The backend](../src/render/backend.ts) draws the block tree with PixiJS. The compiled timeline is derived data.
5. **Play and export.** [runtime.ts](../src/render/runtime.ts) connects preview and export. [output.ts](../src/render/audio/output.ts) and [mix.ts](../src/render/audio/mix.ts) both construct the [SoundGraph](../src/render/audio/graph.ts). An instrument should reach this shared path before a second mixer is considered.

**Implication.** A new editable object belongs in the Mixframe document. Translating it into media for playback is a separate responsibility. Persisting the derived timeline as a second source of truth would make undo, relinking and revision harder.

<!-- page -->

## Where expansion puts pressure on the design

| Evidence in the current tree | Consequence and next check |
| --- | --- |
| [Agent tools](../src/scene/agent/tools.ts) filter command names with TIMED and STILL and select one of two guides. | A new music command could appear in Design by accident. Snapshot today's lists before changing discovery. |
| [The API generator](../scripts/agent-api.mjs) enumerates selected API classes and excludes some methods. | Adding a public method alone cannot establish agent support. Test discovery and invocation separately. |
| [Generate](../src/features/generate/index.ts) already supplies panels, jobs and connection UI. [Inference](../src/ai/inference.ts) also runs independently. | Prove that one model description drives both a standalone form and an embedded panel. Avoid a duplicate provider registry. |
| [Perspective](../src/scene/canvas/perspective.ts) projects a flat box. | A tilted layer does not share a depth buffer with its neighbors. Preserve old projections when introducing a camera. |
| [Node setup](../src/node/index.ts) provides offline sound and a [canvas adapter](../src/node/canvas.ts). | Existing APIs do not establish worklet or 3D compatibility. Test a cold process with the new dependencies. |
| The [CLI](../src/cli.ts) dispatches named tasks including render and MCP. | A scene command does not automatically become a shell command. Document its real invocation path. |

## Failure semantics worth preserving

The command runner rolls back synchronous failures and can roll back a rejected promise before the event loop advances. A late failure may follow an unrelated edit. The agent's multi-step tool also says earlier steps remain applied when a later step fails. One undo entry does not guarantee an atomic transaction.

For a long generation job, capture the intended project and target, run the request away from document history, then validate both again before placement. If the target disappeared, keep the asset available and report that placement was skipped. Test that undo preserves an unrelated intervening edit.

## Evidence still needed

Measure startup cost for each distribution, inspect a real project after a cross-editor handoff, test offline effects after a mid-note seek and compare browser and Node renders on translucent edges. Keep these as open questions until a reproducible fixture and results exist.

---

[Application portfolio](portfolio.md) · [Target architecture](platform-design.md)
