import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function transitionsShortcuts(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const { on, some, has, step, chosen } = shortcutKit(sdk);

  on(
    'transition.audio',
    step(() => {
      for (const c of new Set(chosen().flatMap((x) => E.cuts.linked(x)))) {
        if (B.getType(c).endsWith('/audio')) {
          if (E.next(c) !== null) {
            E.place(c, 'tail', 'cross-fade');
          } else if (E.previous(c) !== null) {
            E.place(c, 'head', 'cross-fade');
          } else {
            E.edge(c, 'head', 'cross-fade');
            E.edge(c, 'tail', 'cross-fade');
          }
        }
      }
    }),
    () => some() && has('transitions'),
  );
  on(
    'transition.add',
    () => {
      for (const id of B.findAllSelected()) {
        if (E.next(id) !== null) {
          E.place(id, 'tail', 'cross-fade');
        } else if (E.previous(id) !== null) {
          E.place(id, 'head', 'cross-fade');
        } else {
          E.edge(id, 'head', 'cross-fade');
          E.edge(id, 'tail', 'cross-fade');
        }
      }
      engine.editor.addUndoStep();
    },
    () => some() && has('transitions'),
  );
}
