# Application portfolio and capability matrix

This is a workflow inventory for SDK 0.37.0 and a proposed expansion plan. A workflow describes what someone can make. A product ID selects an editor. A scene mode describes how the document behaves. They need not have the same name or count.

## What exists and what comes next

| Workflow | State | Main object and useful deliverable |
| --- | --- | --- |
| Image | Existing, via image | Layers, masks, text and adjustments. Retouch a photograph and export a picture. |
| Design and decks | Existing, via image | Pages, artwork and typography. Build a multi-page design and reuse its assets. |
| Video | Existing, via video | Tracks, sequences, shots and sound. Deliver an edited film or exchange a timeline. |
| Generate | Features exist. Standalone editor proposed | A model form, references and job results. Choose a variant and place it in an editor. |
| Motion | Animation exists. Dedicated workspace proposed | Time-varying layers, rigs and cameras. Deliver an editable title sequence. |
| Music | Proposed | Notes, samples, instruments and a tempo map. Score to picture and deliver a mix and stems. |
| Audio | Mixing exists. Dedicated workspace optional | Recordings, fades, processing and routing. Clean dialogue and deliver a mastered file. |
| 3D | Proposed | Meshes, materials, lights and cameras. Assemble a scene, edit geometry and deliver a shot or reusable asset. |

Only `image` and `video` are built-in suite IDs at the audit baseline. See [suite configuration](suite.md). Do not pass proposed IDs to a released SDK. Treat professional reference applications as workflow benchmarks. Feature parity requires its own evidence.

## Decide whether to add a product

Start with a feature if the main task fits an existing canvas or timeline. Add a workspace when the user needs a different arrangement of the same tools. Register a suite product when someone can start a distinct job from the launcher, reopen it unambiguously and finish it independently.

For example, adding a drum pattern to a film belongs in Video. A musician opening a blank arrangement without picture needs a Music entry point. Both should edit the same pattern data.

<!-- page -->

## Proposed capability matrix

**Core** means the default workspace exposes the capability. **Add** means a host can opt in. A dash means the base editor can omit it. This table is a design target, not a compatibility report.

| Workflow | Pages | Picture time | Musical time | Mixer | 3D view | Model forms |
| --- | --- | --- | --- | --- | --- | --- |
| Image | Add | — | — | — | — | Add |
| Design | Core | Add | — | — | Add | Add |
| Video | Add | Core | Add | Core | Add | Add |
| Motion | Add | Core | Add | Add | Core | Add |
| Music | — | Add | Core | Core | — | Add |
| Audio | — | Add | Add | Core | — | Add |
| 3D | — | Add | — | — | Core | Add |
| Generate | — | Add | — | — | Add | Core |

Every row shares asset references, project persistence, command discovery, undo for document edits, and an explicit export contract. A dash does not authorize stripping data. An editor that cannot interpret a block must preserve it or decline the edit safely.

## What each new experience must prove

- **Generate.** Select two models with different inputs. Switching models preserves applicable fields, flags incompatible references and excludes hidden values from the request. A completed result survives reopening and can be placed once.
- **Music.** Audition loops against picture, change one instrument, move a cue and render stems. Notes remain editable after reopening. A hit locked to a frame survives a tempo change.
- **Motion.** Animate a layered title under a camera. Reopen it from the cut, change the text and see the revised shot without baking the title.
- **3D.** First prove scene assembly with imported objects, selection, hierarchy, materials and cameras. Mesh editing is a second milestone. Select faces, extrude, undo and round-trip the geometry before advertising modeling.
- **Audio.** Show an independent need beyond the current mixer. A good test is repairing a short selection in an interview, comparing before and after, then using the repaired source in two edits.

Consider additional categories only after naming the current workaround, the shared capabilities they consume and a realistic first export.

---

[Product vision and strategy](vision.md) · [Current architecture audit](platform-audit.md)
