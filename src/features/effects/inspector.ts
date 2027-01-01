import { pickColor } from '../../editor/components/color-picker';
import { inspectorKit } from '../../editor/inspector/inspector-kit';
import { words } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { useShader, newShader } from '../shaders/shaders';
import { typesOf, propertiesOf } from '../../scene/document/schema';
import type { DesignBlockId } from '../../scene/document/types';
import { labelOfType } from '../../scene/effects/custom-effects';
import { isExtra } from '../../scene/effects/library';
import { kindsOf } from '../../scene/effects/shaders';

type Id = DesignBlockId;

export function effectsInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const { section, codeButton } = inspectorKit(sdk);

  section(
    'effects',
    (id) => B.supportsEffects(id),
    (b, id, p) => {
      const all = B.getEffects(id);
      const fx = all.filter((x) => !B.getType(x).endsWith('effect/color'));
      const blur = B.supportsBlur(id) ? B.getBlur(id) : null;
      b.Section('effects', {
        title: 'Effects',
        children: () => {
          b.Dropdown('add', {
            label: 'Add effect',
            icon: 'plus',
            children: ({ close }) => {
              const item = (label: string, onClick: () => void): void =>
                b.Button(label, {
                  label,
                  variant: 'plain',
                  labelAlignment: 'left',
                  onClick: () => {
                    onClick();
                    close();
                  },
                });
              for (const t of typesOf('effect')) {
                if (
                  t !== 'color' &&
                  t !== 'adjustments' &&
                  (ui.hasFeature('extraEffects') || !isExtra(`effect/${t}`))
                ) {
                  item(labelOfType(`effect/${t}`) ?? words(t), () =>
                    B.appendEffect(id, B.createEffect(t, true)),
                  );
                }
              }
              if (ui.hasFeature('shaders')) {
                b.Separator('own');
                for (const s of E.shaders.list()) {
                  if (kindsOf(s.definition).includes('effect')) {
                    item(s.label, () => useShader(sdk, s.id, 'effect'));
                  }
                }
                item('Write a shader…', () => newShader(sdk, 'effect'));
              }
            },
          });
          if (blur !== null) {
            b.Section('blur', {
              title: 'Blur',
              suffix: { icon: 'trash', tooltip: 'Remove', onClick: () => B.destroy(blur) },
              children: () => p(blur, 'blur/uniform/intensity', { label: 'Amount', factor: 100 }),
            });
          }
          fx.forEach((e) => {
            const type = B.getType(e).slice(13);
            b.Section(`fx.${e}`, {
              title: labelOfType(type) ?? words(type),
              sortable: {
                list: `effects.${id}`,
                index: all.indexOf(e),
                move: (from, to) => {
                  B.moveEffect(id, from, to);
                  engine.editor.addUndoStep();
                },
              },
              suffix: {
                icon: 'trash',
                tooltip: 'Remove',
                onClick: () => B.removeEffect(id, B.getEffects(id).indexOf(e)),
              },
              children: () => {
                if (type === 'effect/chroma-key') {
                  b.Button(`pick.${e}`, {
                    label: 'Pick the backdrop in the picture',
                    icon: 'pipette',
                    isActive: ui.getGlobalStateValue<{ effect: Id } | null>('nle.pick', null)?.effect === e,
                    onClick: () => pickColor(sdk, e, 'effect/chroma-key/key'),
                  });
                }
                for (const k of Object.keys(propertiesOf(type))) {
                  p(e, k, { label: k === 'effect/enabled' ? 'On' : undefined });
                }
                codeButton(b, e);
              },
            });
          });
        },
      });
    },
  );
}
