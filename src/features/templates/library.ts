import { EngineError } from '../../core/errors';
import { addShelf, labelOf } from '../../editor/library';
import type { Mixframe } from '../../editor/sdk';
import { LEADER, leaderLength, starter, STARTERS } from './starters';

/** Fills its part of the library. */
export function stockTemplates(sdk: Mixframe): void {
  const { block: B } = sdk.engine;
  // Saved projects as one clip at the playhead. Your own go in the same shelf: give each the address of a saved project.
  addShelf(sdk, 'ly.img.template', STARTERS, async (a) => {
    const p = sdk.edits.page()!;
    const rate = B.getFloat(sdk.engine.scene.get()!, 'scene/frameRate');
    const own = (a.payload as { starter?: string } | undefined)?.starter;
    const content = own
      ? await starter(own, B.getWidth(p), B.getHeight(p), rate)
      : await fetch(sdk.engine.editor.getAbsoluteURI(a.meta!.uri!)).then((r) => {
          if (!r.ok) {
            throw new EngineError(`The template could not be loaded (${r.status})`);
          }
          return r.text();
        });
    // A leader goes before the picture, and everything else makes room.
    const first = own === LEADER && sdk.edits.root() === p;
    if (first && sdk.edits.cuts.tracks().some((t) => B.getChildren(t).length)) {
      sdk.edits.cuts.makeRoom(0, leaderLength(rate));
    }
    const id = await sdk.edits.templates.insert(content, first ? 0 : undefined);
    B.setName(id, labelOf(a));
    return undefined;
  });
}
