# Product vision and strategy

Mixframe is a free creative suite and an embeddable SDK for making images, presentations, films, music and 3D scenes. The aim is for an editor, a developer and an agent to have the same creative control over the same work. Some of these applications are still proposals. The [portfolio](portfolio.md) records where each stands.

## One job, many disciplines

Imagine cutting a 30-second launch film. The designer has already built a title card for the pitch deck. The editor wants that typography over the product shot, the camera to settle on the final word and the score to resolve as the logo appears. Then the client changes the product name and cuts twelve frames.

In the suite we want to build, the editor can place the title as an editable composition, open its layers, pin a musical event to the reveal and ask the agent to shorten the lead-in. Before committing, the editor can see which timings will move and which placements share the title. The client still gets a film, a deck and a poster. The next revision starts from the same editable material.

That revision is the test of the product. Importing a flat title image and a finished music file can deliver the first cut. Preserving type, timing, instruments and relationships makes the second cut easier.

## What a creator should recognize everywhere

- **A familiar frame.** Choose material in a library, work on a central canvas or arrangement, select an object and inspect its properties. Put time controls where time matters. Leave room for the artwork.
- **A specialist tool where it counts.** A piano roll, a path editor and a 3D viewport demand different gestures. They can share selection rules, keyboard focus, menus, undo and an inspector.
- **An editable result.** A person can inspect what an agent changed, refine a single property and undo the request. If a model returns pixels or sound, identify that output as a media asset. Never imply it contains recoverable layers or notes.
- **A way out.** Open existing material, save a portable project and export a useful deliverable. Show what will be flattened, substituted or omitted before export.

<!-- page -->

## One SDK, several ways to use it

The free browser app at [mixframe.dev](https://mixframe.dev/) is the easiest way to experience the SDK. A creator should be able to complete a local editing job without configuring a provider. External inference can require credentials, connectivity or payment. Show those dependencies before a request leaves the device.

| Surface | What it should let someone do |
| --- | --- |
| Browser suite | Start from a file or blank document, edit locally, save and export. |
| Embedded editor | Mount just the required editor, select features, supply storage and providers, and style the shell. |
| Desktop and mobile | Reuse the web editor with native file access, safe saves and platform-appropriate controls. |
| Server and CLI | Repeat a documented operation on a project, resolve its assets and render without a mounted UI. |
| Assistant and MCP | Discover available commands, inspect the selected work, make a bounded change and report the outcome. |

## Where to invest

Prefer work that removes a repeated handoff. For example, a reusable title with an explicit update policy benefits Design, Motion and Video. A fourth title browser benefits one screen. A useful new editor has a distinct primary object, a distinctive editing interaction and a deliverable someone can finish with it.

Keep the SDK useful to a developer who embeds one editor. An image-only host should be able to leave synthesis and 3D code out of its initial load. A server should be able to edit a title without launching a full application. A binary should open a compatible project from the browser without a second document format.

## How to judge progress

For each release, repeat three jobs with small fixtures. Record steps, elapsed time, output and any lost editability. Establish a baseline before setting performance targets.

1. **First use.** Open a local image, edit type and save the result without a network provider.
2. **Revision.** Change the title in the launch film. Check every intended placement and prove independent copies stayed untouched.
3. **Automation.** Repeat the change through a headless command. Compare the saved scene and representative frames with the interactive result.

The first job protects the existing suite. The second and third guide expansion. A feature earns its place when the next person can keep working on its output.

---

[Application portfolio](portfolio.md)
