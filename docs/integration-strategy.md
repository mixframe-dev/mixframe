# Technical integration strategy

Build each integration around one job a creator can finish. The following experiments are proposals. Keep each behind a feature switch until it passes its browser, persistence and headless checks. Record the exact dependency revision and inspect its dependencies, example assets and distribution terms before shipping.

## Generate · reuse the existing forms

**First job.** A user generates two poster candidates, compares them, places one on a design page and returns to the other after reopening. The same job can start through the inference SDK without mounting an editor.

1. Start from [inference](inference.md), [model types](../src/ai/model-types.ts) and the existing [panels](../src/features/generate/panels.ts). Choose two local test providers with different requirements. One accepts prompt and dimensions. The other requires an image and accepts a strength value.
2. Build a common form from the selected model description. Keep the prompt, references and advanced settings visible in a predictable order. Restore per-model drafts. On submit, validate and send only fields accepted by the active model.
3. Give each run an ID independent of the placement. Track waiting, running, succeeded, failed and cancelled. Distinguish cancelling local observation from confirmed provider cancellation. Never resubmit a paid job just because a view remounted.
4. Store resolved media with the existing [project storage](projects.md). Retain the model ID, sanitized parameters and input references according to host policy. Exclude secrets and expiring download URLs. Distinguish running again from reusing a saved result.
5. Make placement a separate undoable command targeting a stable page or track. Recheck that the target exists. Provide a visible choice of fit, fill or original size. If placement fails, the result remains in the library.

**Pass condition.** Run both paths against the same fixture provider and compare normalized payloads. Switch models mid-job, deliver a late result twice and delete the target. There must be one saved result, no unwanted placement and no second provider call. Undoing placement must leave the asset in the library.

**Defer** a new job service until the existing inference and storage interfaces demonstrably cannot represent this workflow.

<!-- page -->

## Music · evaluate Audio UI as a musical engine

**First job.** Write a short editable cue under dialogue. Audition a replacement loop without restarting picture. Change tempo, pin the final hit to a marker and export a mix and music-only stem.

Use the [Audio UI DAW source at 331d6d8](https://github.com/ouestlabs/audio-ui/tree/331d6d83155d33568149af5411245a6473658dd3/apps/daw/src/lib) as a reference. Its arrangement session creates models and history. Its player supplies live playback and renderArrangement for offline samples. Its clip player uses AudioWorklet. The React application and its page-level session are poor boundaries for a Vue SDK.

### Implementation sequence

1. **Persist a minimal score.** Store tempo events, instrument references, clips and note events with stable IDs. Keep tick units, velocity range and instrument defaults explicit. Support a single command that edits several notes and produces one undo entry.
2. **Prove a bounce first.** Render a known beat interval at 48 kHz. With the same inputs, compare browser and clean Node output. Test instrument-only material and a recorded loop separately. A working OfflineAudioContext alone says little about worklet loading.
3. **Connect one source.** Follow [voice.ts](../src/render/audio/voice.ts) as a precedent for supplying derived audio. Start with a cached PCM mix for a single score. Feed it into the existing graph once. Do not apply master gain or compression twice.
4. **Make revision fast.** Key the cache by score revision, sample hashes, device versions, tempo and sample rate. Recompute affected bars with sufficient lead-in for held notes and tails for delays. Compare a seek into a held note against continuous playback.
5. **Add live editing.** Drive scheduling from the existing transport. Use a piano roll, device controls and a loop browser as views over the saved score. Route separate tracks only when independent sends or stems require them.

### Decision rule

If the Node experiment fails, record the failing dependency. Offer an explicit render from a current frozen stem or reject export with a helpful reason. An outdated bounce must never silently replace a revised score. Keep the original MIDI data with the project.

For sample discovery, begin with user-provided assets. Index tempo, key, instrument, source and usage information. Preview changes without committing. A user accepting a loop should be able to recover its original timing.

<!-- page -->

## Motion and 3D · test PlayCanvas inside the compositor

**First job.** Render two intersecting planes, a lit model and an animated camera between two ordinary Mixframe layers. Mask the result, seek backward and export a transparent still. This exposes ordering, depth, alpha and clock failures in one small scene.

Use the [standalone PlayCanvas engine](https://developer.playcanvas.com/user-manual/engine/standalone/) as the first candidate. [Camera render targets](https://developer.playcanvas.com/user-manual/graphics/cameras/multiple-cameras/) offer a useful boundary. The existing [PixiJS backend](../src/render/backend.ts) should still compose the final frame.

1. **Build one scene adapter.** Map block IDs to entities. Translate transform, material, camera and light properties. Keep only serializable values and asset references in the document. Dispose resources when the scene closes.
2. **Control time from Mixframe.** Set evaluated values for a requested time and render once. Verify frames 0, 12, 48, 12 in that order. Require the two frame-12 images to agree. Disable unseeded simulation in the fixture.
3. **Establish a visual reference.** Start with an isolated render target. Composite its color and alpha as one layer. Check premultiplied edges on black and white, texture orientation, color conversion, resize and resource disposal.
4. **Measure integration cost.** Compare the isolated transfer with a shared WebGL2 experiment. Capture frame time, memory, readbacks and context restoration. Alternate ordinary PixiJS masks and blends before and after each 3D draw to catch stale state.
5. **Test all advertised paths.** Force the native Node path separately from Chrome. Repeat on the target WebViews. Record unsupported extensions and shader diagnostics. Never let a Chrome fallback count as a browserless pass.

A flattened 3D pass only shares depth inside that pass. Put layers that must intersect into one depth group. Preserve ordinary 2D ordering outside it. Offer the first camera and layer tools in Motion before taking on mesh topology.

**Next modeling milestone.** Import a small mesh, edit a face, rebuild normals and bounds, undo, then reload. Prove that the original source asset remains unchanged. Evaluate geometry tooling independently of the renderer choice.

<!-- page -->

## Distribution · ship the same work through each surface

Start from [the rendering guide](rendering.md), [the app build](desktop.md) and [hosting](hosting.md). Keep an editable fixture with known assets alongside each experiment. Record the actual runtime, renderer selection, available codecs, fonts and dependency versions in test results.

| Target | Required demonstration |
| --- | --- |
| Embedded SDK | Mount only Image in a clean host. Inspect the network log for unwanted music or 3D chunks. Unmount and reopen without retained listeners or devices. |
| Browser suite | Create a project in one editor, save, leave and reopen. Verify stable IDs, local media and undo for a new edit. |
| Node and CLI | Render a fixture without mounting Vue. Force the Node renderer, then compare with a separate Chrome job. Verify output dimensions, duration and audio. |
| Tauri desktop | Open a local project, move its folder, relink media, save and export. Exercise a cancelled write and verify the last good project survives. |
| Mobile | Test touch selection, background and resume, imported file ownership, memory pressure and export on a real device. Keep untested targets marked unverified. |
| Agent and MCP | List tools on the same document, perform one edit and inspect the result. Repeat with a locked selection and a missing provider. |

### Turn a feature into an independently loadable editor

Follow [the image product](../src/products/image/index.ts). Compose existing features, define a blank job, arrange the shell and supply shortcuts. Add an entry file, inspect both the build entry list and output handling in [build.mjs](../scripts/build.mjs), and expose the package subpath in [package.json](../package.json). Register the loader in [apps.ts](../src/products/suite/apps.ts). Check app configuration, recent projects and file matching separately.

Test the published shape from a clean consumer. Import the subpath, check declarations, open a blank project, save and reopen through the suite. Compare bundle sizes with the pre-change build. A product that only works through development aliases is unfinished.

### When a platform cannot execute the work

Expose a capability report before accepting a job. Offer a supported substitute with the user's agreement, preserve the editable source and identify the renderer used in the export record. A missing feature must not produce a successful blank frame or silent mix.

---

[Target architecture](platform-design.md) · [Implementation roadmap](platform-roadmap.md)
