import { inspectorKit } from '../../editor/inspector/inspector-kit';
import { NONE } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import ColorCurve from './ColorCurve.vue';
import Wheels from './ColorWheels.vue';
import { loadLut } from './lut-files';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function colorInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const { section } = inspectorKit(sdk);

  const still = (): boolean => engine.runtime.evaluator.still && !ui.model.phone;

  section(
    'color',
    (id) => B.supportsEffects(id),
    (b, id, p, c) => {
      const e = B.getEffects(id).find((x) => B.getType(x).endsWith('effect/color'));
      const k = (n: string): string => `effect/color/${n}`;
      if (e === undefined) {
        const from = ui.getGlobalStateValue<Id | null>('nle.color.copied', null);
        b.Section('color', {
          title: still() ? 'Adjust' : 'Color',
          children: () => {
            b.Text('about', { content: 'Balance, exposure, wheels and curves for this clip alone.' });
            b.Button('start', {
              label: 'Correct color',
              icon: 'wheel',
              color: 'accent',
              onClick: () => {
                E.color(id);
              },
            });
            b.Button('load', {
              label: 'Start from a LUT…',
              icon: 'upload',
              onClick: async () => {
                const [f] = await sdk.utils.pickFiles('.cube', false);
                if (f) {
                  await loadLut(sdk, f, [id]);
                }
              },
            });
            if (from !== null && from !== id && B.isValid(from)) {
              b.Button('paste', {
                label: 'Paste the copied correction',
                icon: 'copy',
                onClick: () => sdk.commands.run('color.copy', { from, clips: [id] }),
              });
            }
          },
        });
        return;
      }
      const dials = (...names: string[]): void => {
        for (const n of names) {
          p(
            e,
            k(n),
            n === 'exposure'
              ? { step: 0.05 }
              : n === 'hue'
                ? { factor: 180, unit: '°' }
                : { factor: 100, ...(n === 'temperature' && still() ? { label: 'Temp' } : {}) },
          );
        }
      };
      const rest = (): void => {
        p(e, k('amount'), { label: 'Amount', factor: 100 });
        b.ButtonGroup('tools', {
          children: () => {
            b.Button('copy', {
              label: 'Copy',
              onClick: () => ui.setGlobalStateValue('nle.color.copied', id),
            });
            const from = ui.getGlobalStateValue<Id | null>('nle.color.copied', null);
            b.Button('paste', {
              label: 'Paste',
              isDisabled: from === null || from === id || !B.isValid(from),
              onClick: () => sdk.commands.run('color.copy', { from: from!, clips: [id] }),
            });
            b.Button('reset', {
              label: 'Reset',
              onClick: () => {
                E.color(id, {}, true);
              },
            });
            if (!engine.runtime.evaluator.still) {
              b.Button('remove', {
                icon: 'trash',
                tooltip: 'Remove',
                onClick: () => B.removeEffect(id, B.getEffects(id).indexOf(e)),
              });
            }
          },
        });
      };
      const tab = c.global<string>('nle.color.tab', 'basic');
      const on = B.getBool(e, 'effect/enabled');
      b.Section('color', {
        title: still() ? 'Adjust' : 'Color',
        suffix: {
          icon: on ? 'eye' : 'eyeOff',
          tooltip: on ? 'Turn off' : 'Turn on',
          onClick: () => B.setBool(e, 'effect/enabled', !on),
        },
        children: () => {
          const parts = [
            {
              id: 'basic',
              label: 'Basic',
              children: () => {
                dials('temperature', 'tint', 'exposure', 'contrast');
                dials('highlights', 'shadows', 'whites', 'blacks');
                dials('saturation', 'vibrance', 'hue');
              },
            },
            {
              id: 'wheels',
              label: 'Wheels',
              children: () => b.View('wheels', { component: Wheels, props: { id: e } }),
            },
            {
              id: 'curves',
              label: 'Curves',
              children: () => b.View('curves', { component: ColorCurve, props: { id: e } }),
            },
            ...(ui.level < 2
              ? []
              : [
                  {
                    id: 'key',
                    label: 'Select',
                    children: () => {
                      p(e, k('key/enabled'), { label: 'Correct one color only' });
                      if (!B.getBool(e, k('key/enabled'))) {
                        return;
                      }
                      p(e, k('key/hue'), { label: 'Color', factor: 360 });
                      p(e, k('key/hueWidth'), { label: 'Range', factor: 360 });
                      p(e, k('key/saturationMin'), { label: 'Saturation from', factor: 100 });
                      p(e, k('key/saturationMax'), { label: 'Saturation to', factor: 100 });
                      p(e, k('key/lumaMin'), { label: 'Brightness from', factor: 100 });
                      p(e, k('key/lumaMax'), { label: 'Brightness to', factor: 100 });
                      p(e, k('key/softness'), { label: 'Softness', factor: 100 });
                      p(e, k('key/invert'), { label: 'Everything else instead' });
                      p(e, k('key/show'), { label: 'Show the selection' });
                      b.Separator('then');
                      p(e, k('key/shiftHue'), { label: 'Hue', factor: 180 });
                      p(e, k('key/saturation'), { label: 'Saturation', factor: 100 });
                      p(e, k('key/exposure'), { label: 'Exposure', factor: 2, step: 0.05 });
                      p(e, k('key/temperature'), { label: 'Temperature', factor: 100 });
                      p(e, k('key/tint'), { label: 'Tint', factor: 100 });
                    },
                  },
                ]),
            {
              id: 'lut',
              label: 'LUT',
              children: () => {
                const uri = B.getString(e, k('lut/fileURI'));
                const luts = ui.getGlobalStateValue<{ uri: string; name: string }[]>('nle.luts', []);
                if (luts.length || uri) {
                  b.Select('lut', {
                    inputLabel: 'LUT',
                    value: uri,
                    values: [
                      NONE,
                      ...luts.map((l) => ({ id: l.uri, label: l.name })),
                      ...(uri && !luts.some((l) => l.uri === uri)
                        ? [
                            {
                              id: uri,
                              label: /^(blob|data):/.test(uri)
                                ? 'Current'
                                : decodeURIComponent(uri.split('/').pop()!),
                            },
                          ]
                        : []),
                    ],
                    setValue: (v) => B.setString(e, k('lut/fileURI'), v as string),
                  });
                }
                b.Button('load', {
                  label: 'Load a .cube file',
                  icon: 'upload',
                  onClick: async () => {
                    const [f] = await sdk.utils.pickFiles('.cube', false);
                    if (f) {
                      await loadLut(sdk, f, [id]);
                    }
                  },
                });
                if (uri) {
                  p(e, k('lut/intensity'), { label: 'Intensity', factor: 100 });
                  b.Select('when', {
                    inputLabel: 'Runs',
                    value: B.getEnum(e, k('lut/when')),
                    values: [
                      { id: 'Last', label: 'After corrections' },
                      { id: 'First', label: 'Before, for log footage' },
                    ],
                    setValue: (v) => B.setEnum(e, k('lut/when'), v as string),
                  });
                }
              },
            },
          ];
          if (still()) {
            // The four everyone uses. The rest is a name to open.
            dials('exposure', 'contrast', 'saturation', 'temperature');
            const fold = (name: string, title: string, children: () => void): void =>
              b.Section(`adjust.${name}`, { title, collapsed: true, children });
            fold('light', 'Light', () => dials('highlights', 'shadows', 'whites', 'blacks'));
            fold('tone', 'Color', () => dials('vibrance', 'tint', 'hue'));
            for (const x of parts.filter(({ id }) => id !== 'basic' && (ui.level === 2 || id === 'curves'))) {
              fold(x.id, x.id === 'key' ? 'One color only' : x.label, x.children);
            }
            fold('more', 'Amount, copy and reset', rest);
            return;
          }
          b.Tabs('parts', { value: tab.value, setValue: tab.setValue, tabs: parts });
          rest();
        },
      });
    },
  );
}
