import { inspectorKit } from '../../editor/inspector/inspector-kit';
import { NONE, values, letterControl } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { typesOf, propertiesOf } from '../../scene/document/schema';
import { isLoop } from '../../scene/effects/custom-effects';

export function animationInspector(sdk: Mixframe): void {
  const { engine } = sdk;
  const B = engine.block;
  const { section, visual, kind } = inspectorKit(sdk);

  section('animation', visual, (b, id, p) =>
    b.Section('animation', {
      title: 'Animation',
      children: () => {
        for (const [slot, label, get, set] of [
          ['in', 'In', B.getInAnimation, B.setInAnimation],
          ['loop', 'Loop', B.getLoopAnimation, B.setLoopAnimation],
          ['out', 'Out', B.getOutAnimation, B.setOutAnimation],
        ] as const) {
          const a = get.call(B, id);
          const types = typesOf('animation').filter(
            (t) => isLoop(t) === (slot === 'loop') && (kind(id) === 'text' || !/_text/.test(t)),
          );
          b.Select(slot, {
            inputLabel: label,
            value: a === null ? '' : B.getType(a).slice(23),
            values: [NONE, ...values(types, 'animation')],
            setValue: (v) => {
              if (v) {
                set.call(B, id, B.createAnimation(v as string, true));
              } else if (a !== null) {
                B.destroy(a);
              }
            },
          });
          if (a === null) {
            continue;
          }
          p(a, 'playback/duration', { label: 'Length', step: 0.1, unit: 's' });
          if (slot !== 'loop') {
            p(a, 'animationEasing', { label: 'Easing' });
          }
          for (const k of Object.keys(propertiesOf(B.getType(a).slice(13)))) {
            if (k.startsWith('animation/')) {
              letterControl(p, a, k);
            }
          }
        }
      },
    }),
  );
}
