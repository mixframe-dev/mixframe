import { EngineError } from '../../core/errors';
import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';
import { picked, dropPicked } from '../../editor/state/picked-cut';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function selectionActions(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const isTrack = (id: Id | null): id is Id => id !== null && B.getType(id).endsWith('/track');
  /** The selection without anything whose parent is also selected. */
  const top = (): Id[] => {
    const s = B.findAllSelected();
    return s.filter((id) => {
      for (let p = B.getParent(id); p !== null; p = B.getParent(p)) {
        if (s.includes(p)) {
          return false;
        }
      }
      return true;
    });
  };
  const nudge = (dx: number, dy: number) => (): void => {
    for (const id of E.withLinked(B.findAllSelected())) {
      if (!B.getType(id).endsWith('/audio')) {
        E.set(id, 'position/x', E.get<number>(id, 'position/x') + dx);
        E.set(id, 'position/y', E.get<number>(id, 'position/y') + dy);
      }
    }
  };
  const { a, page } = actionKit(sdk);

  a('selection.all', () => {
    const all: Id[] = [];
    const visit = (id: Id): void => {
      for (const c of B.getChildren(id)) {
        if (isTrack(c)) {
          visit(c);
        } else {
          all.push(c);
        }
      }
    };
    visit(E.root() ?? page());
    engine.store.select(all);
  });
  a('selection.deselect', () => {
    sdk.ui.setGlobalStateValue('nle.cut', null);
    engine.store.select([]);
  });
  a('selection.delete', () => {
    const cut = picked(sdk);
    if (cut && !top().length) {
      dropPicked(sdk);
      return;
    }
    const gap = sdk.ui.getGlobalStateValue<{ track: Id; at: number } | null>('nle.gap', null);
    if (gap && !top().length) {
      sdk.ui.setGlobalStateValue('nle.gap', null);
      E.cuts.closeGap(gap.track, gap.at);
      return;
    }
    for (const id of top()) {
      if (B.isAllowedByScope(id, 'lifecycle/destroy')) {
        B.destroy(id);
      }
    }
    E.tidy();
  });
  a('selection.duplicate', () => engine.store.select(E.duplicate(top())));
  // Grouped clips stay on their tracks. `selection.combine` makes them one picture, to move and size together in the frame.
  a('selection.group', () => {
    // Without a timeline a group is one thing to move, not clips that are selected together.
    if (ev.still) {
      return sdk.actions.run('selection.combine');
    }
    engine.store.select(E.cuts.group(B.findAllSelected()));
  });
  a('selection.combine', () => {
    // Sound can't be part of a picture, so it is linked to it instead.
    const ids = B.findAllSelected();
    const sound = ids.filter((id) => B.getType(id).endsWith('/audio'));
    const picture = ids.filter((id) => !sound.includes(id));
    if (picture.length < 2 || !B.isGroupable(picture)) {
      throw new EngineError('Pick two or more pictures or texts to combine');
    }
    const g = B.group(picture);
    E.cuts.degroup([g]);
    if (sound.length) {
      E.cuts.link([g, ...sound]);
    }
    engine.store.select([g, ...sound]);
    E.tidy();
  });
  for (const [name, op] of [
    ['union', 'Union'],
    ['subtract', 'Difference'],
    ['intersect', 'Intersection'],
    ['exclude', 'XOR'],
  ] as const) {
    a(`shapes.${name}`, () => {
      B.select(E.figures.combine(B.findAllSelected(), op));
    });
  }
  a('selection.link', () => {
    const ids = B.findAllSelected();
    const other = ids.length === 1 ? E.cuts.partner(ids[0]!) : null;
    if (ids.some((id) => E.cuts.linked(id).length > 1)) {
      E.cuts.unlink(ids);
    } else if (other !== null) {
      E.cuts.link([ids[0]!, other]);
      engine.store.select([ids[0]!, other]);
    } else if (ids.length > 1) {
      E.cuts.link(ids);
    }
  });
  a('selection.ungroup', () => {
    const ids = B.findAllSelected();
    if (ids.some((id) => E.cuts.grouped(id))) {
      E.cuts.degroup(ids);
      return;
    }
    for (const id of ids) {
      if (E.isNest(id)) {
        engine.store.select(E.cuts.unnest(id));
      } else if (B.getType(id).endsWith('/group')) {
        engine.store.select(E.cuts.ungroup(id));
      }
    }
  });
  a('selection.split', () => {
    const at = E.now();
    const under = (id: Id): boolean => at > ev.start(id) + 0.03 && at < ev.end(id) - 0.03;
    const ids = (
      top().length
        ? top()
        : B.getChildren(E.root() ?? page())
            .filter(isTrack)
            .flatMap((t) => B.getChildren(t))
    ).filter(under);
    if (ids.length) {
      engine.store.select(ids.map((id) => B.split(id, at - ev.start(id))));
    }
  });
  for (const name of ['bringForward', 'sendBackward', 'bringToFront', 'sendToBack'] as const) {
    a(`selection.${name}`, () => {
      for (const s of B.findAllSelected()) {
        const t = B.getParent(s);
        B[name](isTrack(t) ? t : s);
      }
    });
  }
  for (const [name, x, y] of [
    ['Up', 0, -1],
    ['Down', 0, 1],
    ['Left', -1, 0],
    ['Right', 1, 0],
  ] as const) {
    a(`selection.nudge${name}`, nudge(x, y));
    a(`selection.nudge${name}Extended`, nudge(x * 10, y * 10));
  }
  a('copy', () => E.copy(top()));
  a('paste.attributes', () => {
    if (!E.copied) {
      sdk.ui.showNotification({ message: 'Copy a clip first', type: 'info' });
      return;
    }
    if (top().length) {
      sdk.ui.setGlobalStateValue('nle.attributes', true);
    }
  });
  a('paste', () => {
    const l = E.paste();
    if (l.length) {
      engine.store.select(l);
    }
  });
}
