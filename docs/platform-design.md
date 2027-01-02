# Target architecture and engineering principles

This proposal extends the layers in [the current architecture](architecture.md). Keep the existing package, separate entry points and feature composition. Add a new dependency only after measuring what it costs a host that never uses it.

## Separate the choices a host makes

| Question | Owner | Example |
| --- | --- | --- |
| What launches and opens this file? | Product and project association | Video |
| How does the document interpret time? | Scene and evaluator | Timed scene with a musical map |
| Which operations are meaningful here? | Command definitions, scene and selection | Move a cue, edit a note |
| Which operations can run here? | Runtime, providers and host policy | Offline instrument available, network provider disabled |
| Which controls are visible? | Workspace and feature layout | Piano roll below the picture |

A host hiding a control has made a presentation choice. Enforce permissions at execution too. A headless command should work with no visible panel when the document, host and runtime permit it.

## Migrate one capability at a time

1. Capture the existing Design and Video tool lists and disabled reasons for blank, selected and locked fixtures. Preserve identifiers used by saved projects and external agents.
2. Add optional requirements to a small family of commands. Use explicit concepts such as timed scene, editable selection and installed instrument. Keep the compatibility filter for untouched commands.
3. Resolve requirements once for UI controls, agent discovery and execution. Report missing, disabled or denied separately. Recheck selection and locks when the command runs.
4. Compare old and new lists. Explain intentional differences in tests. Generate short task instructions from active features, including what they can inspect.
5. Retire each name-based rule only after every affected command has coverage. Keep old scene modes readable. A new workspace need not add a new mode.

**Example.** A video editor with musical tools enabled should accept a note edit in a selected MIDI clip. A video editor with no instrument renderer may still inspect the notes. An image-only host should never offer that operation. This distinction makes a partially supported document understandable without silently damaging it.

<!-- page -->

## Make ownership explicit at each handoff

Keep stable IDs for source assets, editable objects and placements. A proposed linked composition has an ID, a source revision and placement-local timing and transforms. A cached rendered image has a fingerprint of those inputs and can be discarded. A model result has an asset ID and provenance. It becomes editable media when placed.

| User choice | Meaning on the next revision |
| --- | --- |
| Place a linked composition | Local framing stays local. Show affected placements before updating their source revision. |
| Make independent | Copy the editable subtree, remap internal references and retain shared immutable media. |
| Render a copy | Save a derived asset with the source revision and settings. Later source edits leave the copy unchanged. |

Start with links inside a single project. Detect cycles before committing a link. If a referenced asset is missing, retain its identifier and offer relinking. Reject a final render that requires missing inputs unless the caller explicitly selects an available substitute.

## Establish a common time contract

Use the scene's existing timing for editorial placement. Keep musical events in beats or ticks and convert through the tempo map. Keep a picture pin as a frame index with a rational frame rate. Derive sample positions directly from absolute time at the output rate, rounding once at the boundary.

At 24 fps and 48 kHz, frame 240 starts at sample 480,000. A cue 20 quarter notes from the origin at 120 BPM starts there too. At 100 BPM the beat-locked cue moves to 12 seconds. A frame-locked cue stays at 10 seconds. If one event must satisfy both, show the conflict and offer a tempo adjustment or a change of anchor.

For fractional rates such as 24000/1001, compute each boundary from its index. Do not accumulate rounded frame durations. Use the same conversion for preview, offline audio, automation, frame grabs and export ranges.

## Keep platform details at the edges

The SDK owns project meaning and validation. Runtime adapters own canvas, codecs, audio devices and file access. Vue owns presentation. Tauri owns platform integration. Keep live graphics objects, provider secrets, temporary URLs and operating-system handles out of saved scenes. Recreate them from asset references and host configuration on open.

---

[Current architecture audit](platform-audit.md) · [Technical integration strategy](integration-strategy.md)
