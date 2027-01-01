import { type Builder, report } from '../../editor/components/builder';
import { inspectorKit } from '../../editor/inspector/inspector-kit';
import { FONTS, values, letterControl } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { addFont } from './fonts';
import { propertiesOf } from '../../scene/document/schema';
import type { DesignBlockId } from '../../scene/document/types';
import { CURVES } from '../../scene/shapes/vector';

type Id = DesignBlockId;

/** The typeface of some letters, and a way to add one. */
export function fontControl(
  sdk: Mixframe,
  b: Builder,
  id: Id,
  span: readonly [from: number, to: number],
): void {
  const { ui, engine } = sdk;
  const B = engine.block;
  const now = B.getTypefaces(id, ...span)[0]!;
  const faces = [
    ...FONTS,
    ...ui.getGlobalStateValue<typeof FONTS>('typefaces', []),
    ...engine.store.all().flatMap((x) => {
      const f = x.props['text/typeface'] as (typeof FONTS)[0] | undefined;
      return f?.fonts.length ? [f] : [];
    }),
  ];
  const several = B.getTypefaces(id, ...span).length > 1;
  b.Select('font', {
    inputLabel: 'Font',
    value: several ? '' : now.name,
    values: [
      ...(several ? [{ id: '', label: 'Several' }] : []),
      ...[...new Set([...faces.map((f) => f.name), now.name])].map((n) => ({
        id: n,
        label: n.split(',')[0]!.replace(/"/g, '').replace('ui-monospace', 'Monospace'),
      })),
      { id: 'upload', label: 'Add a font…' },
    ],
    setValue: async (v) => {
      if (v === 'upload') {
        try {
          const face = await addFont(sdk);
          if (face) {
            B.setTypeface(id, face, ...span);
            engine.editor.addUndoStep();
          }
        } catch (e) {
          report(sdk, e);
        }
      } else if (v) {
        // Out of the interface's state, which can't be stored as it is.
        const face = JSON.parse(JSON.stringify(faces.find((f) => f.name === v) ?? now)) as typeof now;
        B.setTypeface(id, face, ...span);
      }
    },
  });
}

export function textInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const { section, kind, more } = inspectorKit(sdk);

  section(
    'text',
    (id) => kind(id) === 'text',
    (b, id, p) =>
      b.Section('text', {
        title: 'Text',
        children: () => {
          // Letters selected while typing on the canvas, or the whole text.
          const cursor = ui.getGlobalStateValue<{ id: Id; from: number; to: number } | null>(
            'nle.text.range',
            null,
          );
          const part = cursor?.id === id && cursor.to > cursor.from ? cursor : null;
          const R = part ? ([part.from, part.to] as const) : ([] as const);
          const length = B.getString(id, 'text/text').length;
          const span = part ? R : ([0, length] as const);
          if (B.isAllowedByScope(id, 'text/edit')) {
            b.TextArea('content', {
              value: B.getString(id, 'text/text'),
              setValue: (v) => {
                if (E.captions.is(id)) {
                  E.captions.text(id, v);
                } else {
                  B.replaceText(id, v);
                }
              },
            });
          }
          if (!B.isAllowedByScope(id, 'text/character')) {
            return;
          }
          if (part) {
            b.Text('part', {
              content: `Styling “${B.getString(id, 'text/text').slice(part.from, part.to).slice(0, 24)}”`,
            });
          }
          fontControl(sdk, b, id, [span[0] ?? 0, span[1] ?? length]);
          if (part) {
            b.NumberInput('size', {
              inputLabel: 'Size',
              value: B.getTextFontSizes(id, {}, ...R)[0]!,
              min: 1,
              step: 1,
              setValue: (v) => B.setTextFontSize(id, v, {}, ...R),
            });
            b.Select('weight', {
              inputLabel: 'Weight',
              value: B.getTextFontWeights(id, ...R)[0]!,
              values: values(B.getEnumValues('text/fontWeight')),
              setValue: (v) => B.setTextFontWeight(id, v as string, ...R),
            });
            b.ColorInput('ink', {
              inputLabel: 'Color',
              value: B.getTextColors(id, ...R)[0]!,
              setValue: (v) => B.setTextColor(id, v, ...R),
            });
          } else {
            p(id, 'text/fontSize', { label: 'Size' });
            const w = B.getTextFontWeights(id, 0, length);
            if (w.length > 1) {
              b.Select('weight', {
                inputLabel: 'Weight',
                value: '',
                values: [{ id: '', label: 'Several' }, ...values(B.getEnumValues('text/fontWeight'))],
                setValue: (v) => {
                  if (v) {
                    B.setTextFontWeight(id, v as string, 0, length);
                  }
                },
              });
            } else {
              p(id, 'text/fontWeight', { label: 'Weight' });
            }
            const ink = B.getFill(id);
            if (ui.level < 2 && ink !== null && B.getType(ink).endsWith('fill/color')) {
              p(ink, 'fill/color/value', { label: 'Color' });
            }
          }
          b.ButtonGroup('look', {
            inputLabel: 'Style',
            children: () => {
              const italic = B.getTextFontStyles(id, ...span).every((x) => x === 'italic');
              const has = (l: string): boolean =>
                B.getTextDecorations(id, ...span).every((d) => d.lines.includes(l));
              b.Button('italic', {
                icon: 'italic',
                tooltip: 'Italic',
                isActive: italic,
                onClick: () => B.setTextFontStyle(id, italic ? 'normal' : 'italic', ...span),
              });
              b.Button('underline', {
                icon: 'underline',
                tooltip: 'Underline',
                isActive: has('Underline'),
                onClick: () => B.toggleTextDecorationUnderline(id, ...span),
              });
              b.Button('strike', {
                icon: 'strike',
                tooltip: 'Strikethrough',
                isActive: has('Strikethrough'),
                onClick: () => B.toggleTextDecorationStrikethrough(id, ...span),
              });
              const caps = B.getTextCases(id, ...span).every((x) => x === 'Uppercase');
              b.Button('caps', {
                icon: 'caps',
                tooltip: 'All capitals',
                isActive: caps,
                onClick: () => B.setTextCase(id, caps ? 'Normal' : 'Uppercase', ...span),
              });
            },
          });
          b.ButtonGroup('style', {
            inputLabel: 'Align',
            children: () => {
              for (const [v, icon] of [
                ['Left', 'alignLeft'],
                ['Center', 'alignCenter'],
                ['Right', 'alignRight'],
              ] as const) {
                b.Button(v, {
                  icon,
                  tooltip: v,
                  isActive: B.getEnum(id, 'text/horizontalAlignment') === v,
                  onClick: () => B.setEnum(id, 'text/horizontalAlignment', v),
                });
              }
            },
          });
          if (!E.captions.is(id)) {
            b.ButtonGroup('list', {
              inputLabel: 'List',
              children: () => {
                const rows = B.getTextParagraphIndices(id, ...span);
                const is = (x: string): boolean => rows.every((r) => B.getTextListStyle(id, r) === x);
                for (const [v, icon, tip] of [
                  ['Unordered', 'bullets', 'Bullets'],
                  ['Ordered', 'numbers', 'Numbers'],
                ] as const) {
                  b.Button(v, {
                    icon,
                    tooltip: tip,
                    isActive: is(v),
                    onClick: () => {
                      const next = is(v) ? 'None' : v;
                      for (const r of rows) {
                        B.setTextListStyle(id, next, r);
                      }
                    },
                  });
                }
              },
            });
          }
          more(b, 'text', () => {
            p(id, 'text/letterSpacing', { label: 'Tracking', factor: 1000 });
            p(id, 'text/lineHeight', { label: 'Leading', factor: 100, unit: '%' });
            if (!part) {
              p(id, 'text/case', { label: 'Case' });
              b.Checkbox('shrink', {
                inputLabel: 'Shrink to fit its box',
                value: B.getBool(id, 'text/automaticFontSizeEnabled'),
                setValue: (v) => {
                  if (v) {
                    const w = B.getFrameWidth(id);
                    const tall = B.getFrameHeight(id);
                    B.setWidthMode(id, 'Absolute');
                    B.setWidth(id, w);
                    B.setHeightMode(id, 'Absolute');
                    B.setHeight(id, tall);
                  }
                  B.setBool(id, 'text/automaticFontSizeEnabled', v);
                },
              });
            }
            p(id, 'backgroundColor/enabled', { label: 'Background' });
            if (B.isBackgroundColorEnabled(id)) {
              p(id, 'backgroundColor/color', { label: 'Color' });
              p(id, 'backgroundColor/paddingLeft', {
                label: 'Padding X',
                also: ['backgroundColor/paddingRight'],
              });
              p(id, 'backgroundColor/paddingTop', {
                label: 'Padding Y',
                also: ['backgroundColor/paddingBottom'],
              });
              p(id, 'backgroundColor/cornerRadius', { label: 'Corner' });
            }
          });
        },
      }),
  );
  section(
    'spoken',
    (id) => kind(id) === 'text' && B.getTextTimings(id).length > 0,
    (b, id, p) =>
      b.Section('spoken', {
        title: 'Spoken word',
        children: () => {
          const h = (k: string): string => `text/highlight/${k}`;
          const mode = B.getEnum(id, h('mode'));
          b.Select('mode', {
            inputLabel: 'Highlight',
            value: mode,
            values: [
              { id: 'None', label: 'Off' },
              { id: 'Word', label: 'The word being said' },
              { id: 'Spoken', label: 'Everything said so far' },
              { id: 'Reveal', label: 'Words appear as said' },
            ],
            setValue: (v) => B.setEnum(id, h('mode'), v as string),
          });
          if (mode === 'None') {
            return;
          }
          p(id, h('color'), { label: 'Color' });
          p(id, h('scale'), { label: 'Grow', factor: 100, unit: '%', min: 50, max: 200, step: 1 });
          p(id, h('box'), { label: 'Box behind it' });
          if (B.getBool(id, h('box'))) {
            p(id, h('boxColor'), { label: 'Box color' });
            p(id, h('boxRadius'), { label: 'Box corner', factor: 100, step: 1 });
          }
        },
      }),
  );
  section(
    'curve',
    (id) => kind(id) === 'text' && !E.captions.is(id),
    (b, id, p) => {
      const line = B.getString(id, 'text/path');
      const bent = B.getEnum(id, 'text/warpStyle');
      const open = ui.getGlobalStateValue<Id | null>('nle.path', null) === id;
      b.Section('curve', {
        title: 'Curve and warp',
        collapsed: !line && bent === 'None',
        children: () => {
          b.Dropdown('path', {
            inputLabel: 'Along a line',
            label: line ? 'Curved' : 'Straight',
            children: ({ close }) => {
              for (const c of [null, ...CURVES] as const) {
                b.Button(`curve.${c ?? 'none'}`, {
                  label: c ?? 'Straight',
                  variant: 'plain',
                  labelAlignment: 'left',
                  onClick: () => {
                    close();
                    E.figures.curve(id, c);
                    if (c === null) {
                      ui.setGlobalStateValue('nle.path', null);
                    }
                  },
                });
              }
            },
          });
          if (line) {
            p(id, 'text/pathOffset', { label: 'Move along', factor: 100, unit: '%' });
            p(id, 'text/pathFlipped', { label: 'Other side' });
            b.Button('edit', {
              label: open ? 'Done' : 'Edit the line',
              icon: open ? 'check' : 'pen',
              isActive: open,
              onClick: () => ui.setGlobalStateValue('nle.path', open ? null : id),
            });
          }
          p(id, 'text/warpStyle', { label: 'Warp' });
          if (bent !== 'None') {
            p(id, 'text/warpBend', { label: 'Bend', factor: 100, unit: '%' });
            p(id, 'text/warpHorizontalDistortion', { label: 'Left to right', factor: 100, unit: '%' });
            p(id, 'text/warpVerticalDistortion', { label: 'Top to bottom', factor: 100, unit: '%' });
          }
        },
      });
    },
  );
  section(
    'letters',
    (id) => kind(id) === 'text',
    (b, id, p) => {
      const list = B.getModifiers(id);
      b.Section('letters', {
        title: 'Letter by letter',
        collapsed: !list.length,
        children: () => {
          b.Text('what', {
            content: 'Moves a range of letters. Keyframe the range to sweep it through the text.',
          });
          b.Button('add', {
            label: 'Add',
            icon: 'plus',
            onClick: () => {
              const m = B.createModifier('text', true);
              B.appendModifier(id, m);
              B.setFloat(m, 'modifier/text/y', 0.5);
            },
          });
          list.forEach((m, i) =>
            b.Section(`mod.${m}`, {
              title: 'Letters',
              suffix: { icon: 'trash', tooltip: 'Remove', onClick: () => B.removeModifier(id, i) },
              children: () => {
                for (const k of Object.keys(propertiesOf('modifier/text'))) {
                  if (
                    !(/\/color$/.test(k) && !B.getBool(m, 'modifier/text/colorEnabled')) &&
                    !(/\/stroke(Color|Width)$/.test(k) && !B.getBool(m, 'modifier/text/strokeEnabled')) &&
                    !(k.endsWith('/spoken') && !B.getTextTimings(id).length)
                  ) {
                    letterControl(p, m, k);
                  }
                }
              },
            }),
          );
        },
      });
    },
  );
}
