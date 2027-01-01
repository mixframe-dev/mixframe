import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function historyActions(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  /** Undo can reach into a sequence that isn't open. Show it then, so nothing changes out of sight. */
  const travel = (go: () => void) => (): void => {
    const before = engine.store.state.blocks;
    const here = page();
    go();
    const after = engine.store.state.blocks;
    const touched = new Set<Id>();
    if (!sdk.ui.hasFeature('sequences') || engine.scene.getPages().length < 2) {
      return;
    }
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)].map(Number))) {
      if (before[id] !== after[id]) {
        for (
          let at: Id | null = id, blocks = after[id] ? after : before;
          at !== null && blocks[at];
          at = blocks[at]!.parent
        ) {
          if (blocks[at]!.type === 'page' && after[at]) {
            touched.add(at);
          }
        }
      }
    }
    if (touched.size && here !== null && !touched.has(here)) {
      E.sequences.open([...touched][0]!);
    }
  };
  const { a, page } = actionKit(sdk);

  a(
    'history.undo',
    travel(() => engine.editor.undo()),
  );
  a(
    'history.redo',
    travel(() => engine.editor.redo()),
  );
  a('history.addStep', () => engine.editor.addUndoStep());
}
