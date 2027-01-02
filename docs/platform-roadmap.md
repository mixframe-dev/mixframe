# Implementation roadmap

This is a proposed order of work, with release decisions based on evidence. The fastest way to exercise the whole SDK is a small Generate editor. Music and 3D carry larger runtime risks. Investigate those risks early, before committing to production interfaces.

## First four pull requests

| Work | Deliverable | Evidence required to merge |
| --- | --- | --- |
| 01 · Capture current behavior | Small Design and Video scenes, a locked variant of each, tool-list snapshots and two representative output frames. | Existing fixtures reopen. Tests explain intentionally different tool lists. No changes to public behavior. |
| 02 · Add capability checks | Migrate one family of time-dependent commands to explicit requirements. Keep compatibility for every other family. | UI, SDK and MCP agree on availability for those fixtures. Calling a denied command directly leaves history unchanged. |
| 03 · Prove a reusable model form | Two local providers, a shared form and draft handling in the existing Generate panel. | Switching models drops invalid outgoing fields. Browser and headless calls produce equivalent payloads. No live credentials required. |
| 04 · Offer standalone Generate | A lazy product, jobs and a result library using the same form. Support placing a result on an existing design. | A clean installed package opens the editor. Save and reopen preserve results. Undo removes the placement. An Image-only host avoids the extra editor. |

Work 03 can start as soon as the baseline fixtures exist. Work 04 depends on the form and on explicit capability checks for its actions. Avoid making the first release wait for a full rewrite of command discovery.

## Investigations to start alongside the first release

- **Music.** Bounce an instrument plus one recorded loop in a browser and in Node. Identify which modules import page state or require worklets. Save a sample comparison and the exact environment.
- **3D.** Render a transparent PlayCanvas scene within PixiJS. Check out-of-order seeks and verify a normal masked image renders correctly immediately afterward. Save reference frames and timings.
- **Handoff.** Place a design twice, once linked and once independent. Change one word. Verify only the linked title updates. Begin within a single saved project.

Each investigation ends with a short decision record. Include the tested revision, failures, alternatives, whether the experiment can graduate and the smallest next change.

<!-- page -->

## From experiments to releases

| Milestone | Depends on | Completion test |
| --- | --- | --- |
| Editable score in Video | Validated bounce and time conversion | Edit notes against picture, seek, undo, reopen and render the same final hit. |
| Independent Music editor | Editable score and sample access | Start without video. Audition, arrange and replace a loop. Export a mix and individual stems. |
| Motion workspace | Editable composition handoff | Open a title from Video, change text and curves, then return to the same shot and playhead. |
| Camera and depth groups | Passing 3D experiment and Motion time evaluation | Two planes intersect correctly under an animated camera. Existing 2D designs render unchanged. |
| 3D scene editor | Camera, hierarchy and asset handling | Import a model, edit its material and lighting, reopen and render it from a second camera. |
| Mesh tools | Geometry persistence and undo | Extrude selected faces, undo, redo and round-trip an exported mesh. |
| Dedicated Audio editor | Evidence of a separate recording workflow | Repair a selected region and compare it with the original in two edits. |

Music and Motion can advance independently. A failed 3D experiment does not block 2D motion design. A failed live scheduling experiment can still yield an offline score workflow if the limitation is visible and the saved score stays editable.

## Release review

Before exposing a new default in the free app, install the built SDK in a separate host. Run the target workflow with no cloud credentials, then with a configured provider when applicable. Repeat the promised headless operation and the relevant binary checks. Compare with the baseline for startup size, output quality and project reopening.

**Roll back the feature independently.** Keep its loader optional. If a saved project includes unsupported data, retain the data and explain the missing capability or open read-only. Exercise that path before shipping a new format.

## What to postpone

Defer cross-project live links, a native audio plug-in host and advanced simulation until the simpler workflows expose a concrete limitation. Record each deferral with the user task that would justify revisiting it. Avoid using the number of editor icons as a measure of progress.

---

[Technical integration strategy](integration-strategy.md) · [Agent development handbook](agent-handbook.md)
