import { report } from '../../editor/components/builder';
import { propertyControl, FONTS } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';

export function viewerInspector(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  const B = engine.block;

  ui.registerComponent('ly.img.inspector.page', ({ builder: b }) => {
    const p = engine.scene.getCurrentPage();
    const s = engine.scene.get();
    if (p === null || s === null) {
      return;
    }
    if (!ui.hasFeature('frameSize')) {
      b.Text('pick', { content: 'Select something on the timeline or the picture to change it.' });
      return;
    }
    b.Section('frame', {
      title: engine.runtime.evaluator.still ? 'Canvas' : 'Frame',
      collapsed: engine.runtime.evaluator.still,
      children: () => {
        b.NumberInput('w', {
          inputLabel: 'Width',
          value: B.getWidth(p),
          min: 16,
          max: 7680,
          unit: 'px',
          setValue: (v) => B.setWidth(p, Math.round(v)),
        });
        b.NumberInput('h', {
          inputLabel: 'Height',
          value: B.getHeight(p),
          min: 16,
          max: 7680,
          unit: 'px',
          setValue: (v) => B.setHeight(p, Math.round(v)),
        });
        const { still } = engine.runtime.evaluator;
        if (!still) {
          b.Select('fps', {
            inputLabel: 'Frame rate',
            value: String(B.getFloat(s, 'scene/frameRate')),
            values: [
              ...new Set([23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, B.getFloat(s, 'scene/frameRate')]),
            ]
              .sort((x, y) => x - y)
              .map((n) => ({ id: String(n), label: `${n} fps` })),
            setValue: (v) => B.setFloat(s, 'scene/frameRate', Number(v)),
          });
        }
        const f = B.getFill(p);
        if (f !== null) {
          propertyControl(sdk, b, f, 'fill/color/value', { label: 'Background' });
        }
        if (!still) {
          propertyControl(sdk, b, p, 'playback/volume', { label: 'Volume', factor: 100 });
        }
      },
    });
    if (!ui.hasFeature('variables')) {
      return;
    }
    const V = engine.variable;
    const names = V.findAllKeys();
    const KIND = {
      String: 'Text',
      Color: 'Color',
      Number: 'Number',
      Image: 'Picture',
      Typeface: 'Font',
    } as const;
    b.Section('variables', {
      title: 'Variables',
      collapsed: !names.length,
      children: () => {
        b.Text('hint', {
          content:
            'Write {{name}} in any text, or link a clip’s color, font, size or picture under Template in its settings.',
        });
        for (const n of names) {
          const type = V.getType(n);
          const suffix = {
            icon: 'more',
            tooltip: 'Rename or remove',
            onClick: () =>
              ui.setGlobalStateValue(
                'nle.variable',
                ui.getGlobalStateValue('nle.variable', null) === n ? null : n,
              ),
          };
          if (type === 'Color') {
            b.ColorInput(n, {
              inputLabel: n,
              value: V.getColor(n),
              setValue: (v) => V.setColor(n, v),
              suffix,
            });
          } else if (type === 'Number') {
            b.NumberInput(n, {
              inputLabel: n,
              value: V.getNumber(n),
              setValue: (v) => V.setNumber(n, v),
              suffix,
            });
          } else if (type === 'Typeface') {
            b.Select(n, {
              inputLabel: n,
              value: V.getTypeface(n).name,
              values: [
                ...new Set([
                  ...FONTS.map((f) => f.name),
                  ...ui.getGlobalStateValue<typeof FONTS>('typefaces', []).map((f) => f.name),
                  V.getTypeface(n).name,
                ]),
              ].map((f) => ({
                id: f,
                label: f.split(',')[0]!.replace(/"/g, '').replace('ui-monospace', 'Monospace'),
              })),
              setValue: (v) =>
                V.setTypeface(
                  n,
                  [...FONTS, ...ui.getGlobalStateValue<typeof FONTS>('typefaces', [])].find(
                    (f) => f.name === v,
                  ) ?? V.getTypeface(n),
                ),
              suffix,
            });
          } else {
            b.TextInput(n, {
              inputLabel: n,
              value: type === 'Image' ? V.getImage(n) : V.getString(n),
              placeholder: type === 'Image' ? 'https://…' : undefined,
              setValue: (v) => V.setAny(n, v),
              suffix,
            });
          }
          if (ui.getGlobalStateValue('nle.variable', null) === n) {
            b.TextInput(`${n}.rename`, {
              inputLabel: 'Name',
              value: n,
              setValue: (v) => {
                try {
                  V.rename(n, v.trim());
                  ui.setGlobalStateValue('nle.variable', null);
                } catch (e) {
                  report(sdk, e);
                }
              },
            });
            b.Button(`${n}.remove`, {
              label: 'Remove',
              icon: 'trash',
              onClick: () => {
                V.detachUses(n);
                V.remove(n);
                ui.setGlobalStateValue('nle.variable', null);
              },
            });
          }
        }
        b.Dropdown('add', {
          label: 'Add a variable',
          icon: 'plus',
          children: ({ close }) => {
            for (const [type, label] of Object.entries(KIND)) {
              b.Button(`add.${type}`, {
                label,
                variant: 'plain',
                labelAlignment: 'left',
                onClick: () => {
                  const stem = label.toLowerCase();
                  let n = 1;
                  while (V.has(`${stem}${n}`)) {
                    n++;
                  }
                  const name = `${stem}${n}`;
                  if (type === 'Color') {
                    V.setColor(name, { r: 1, g: 0.52, b: 0.38, a: 1 });
                  } else if (type === 'Number') {
                    V.setNumber(name, 0);
                  } else if (type === 'Image') {
                    V.setImage(name, '');
                  } else if (type === 'Typeface') {
                    V.setTypeface(name, FONTS[0]!);
                  } else {
                    V.setString(name, '');
                  }
                  ui.setGlobalStateValue('nle.variable', name);
                  close();
                },
              });
            }
          },
        });
      },
    });
  });
}
