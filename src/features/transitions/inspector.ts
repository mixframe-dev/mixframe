import type { SelectValue, Builder } from '../../editor/components/builder';
import { type Prop, inspectorKit } from '../../editor/inspector/inspector-kit';
import { NONE, values, propertyControl } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { type Side3, picked, dropPicked } from '../../editor/state/picked-cut';
import { typesOf, propertiesOf } from '../../scene/document/schema';
import type { DesignBlockId } from '../../scene/document/types';
import { isExtra } from '../../scene/effects/library';
import { kindsOf } from '../../scene/effects/shaders';

type Id = DesignBlockId;

export function transitionsInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const TYPES_OF_CUT = (now = ''): SelectValue[] => {
    const l = typesOf('transition').filter(
      (x) => x === now || ui.hasFeature('extraEffects') || !isExtra(`transition/${x}`),
    );
    for (const s of E.shaders.list()) {
      if (kindsOf(s.definition).includes('transition')) {
        l.push(E.shaders.typeOf(s.id, 'transition').slice(11));
      }
    }
    if (now && !l.includes(now)) {
      l.push(now);
    }
    return [NONE, ...values(l, 'transition')];
  };
  /** Type, length and settings of one transition. */
  const cutRows = (b: Builder, p: Prop, key: string, label: string, clip: Id, side: Side3): void => {
    const x = side === 'join' ? B.getTransition(clip) : B.getEdgeTransition(clip, side);
    b.Select(key, {
      inputLabel: label,
      value: x === null ? '' : B.getType(x).slice(24),
      values: TYPES_OF_CUT(x === null ? '' : B.getType(x).slice(24)),
      setValue: (v) =>
        side === 'join'
          ? E.transition(clip, (v as string) || null)
          : E.edge(clip, side, (v as string) || null),
    });
    if (x === null) {
      return;
    }
    b.NumberInput(`${key}.length`, {
      inputLabel: 'Length',
      value: B.getDuration(x),
      min: 0.05,
      max: 30,
      step: 0.1,
      unit: 's',
      setValue: (v) =>
        side === 'join' ? E.setTransitionDuration(clip, v) : E.setEdgeDuration(clip, side, v),
    });
    for (const k of Object.keys(propertiesOf(B.getType(x).slice(13)))) {
      if (k !== 'playback/duration') {
        p(x, k);
      }
    }
    codeButton(b, x);
  };
  const { codeButton, section, kind } = inspectorKit(sdk);

  section(
    'transition',
    (id) => kind(id) !== 'audio' && kind(id) !== 'adjustment',
    (b, id, p) =>
      b.Section('transition', {
        title: 'Transitions',
        children: () => {
          const before = E.previous(id);
          const join = before !== null && B.getTransition(before) !== null;
          if (!join) {
            cutRows(b, p, 'start', 'Start', id, 'head');
          }
          if (E.next(id) !== null && B.supportsTransition(id)) {
            cutRows(b, p, 'type', 'To next clip', id, 'join');
          }
          if (E.next(id) === null || B.getTransition(id) === null) {
            cutRows(b, p, 'end', 'End', id, 'tail');
          }
        },
      }),
  );
  ui.registerComponent('nle.inspector.cut', ({ builder: b }) => {
    const c = picked(sdk);
    if (!c) {
      return;
    }
    const p: Prop = (i, k, o) => propertyControl(sdk, b, i, k, o);
    b.Section('cut', {
      title: { join: 'Transition between clips', head: 'Start of the clip', tail: 'End of the clip' }[c.side],
      children: () => {
        if (E.isSound(c.clip)) {
          b.NumberInput('length', {
            inputLabel: c.side === 'head' ? 'Fade in' : 'Fade out',
            value: E.edges(c.clip)[c.side as 'head'],
            min: 0,
            max: 30,
            step: 0.1,
            unit: 's',
            setValue: (v) => E.edge(c.clip, c.side as 'head', v > 0 ? 'fade' : null, v),
          });
        } else {
          cutRows(b, p, 'type', 'Type', c.clip, c.side);
        }
        b.Button('remove', { label: 'Remove', icon: 'trash', onClick: () => dropPicked(sdk) });
      },
    });
  });
}
