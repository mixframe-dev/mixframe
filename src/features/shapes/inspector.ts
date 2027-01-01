import { report } from '../../editor/components/builder';
import { type Prop, inspectorKit } from '../../editor/inspector/inspector-kit';
import { words, DEG } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { propertiesOf } from '../../scene/document/schema';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function shapesInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  /** A section with an on/off switch in its title. */
  const toggled = (name: string, title: string, property: string, rows: (p: Prop, id: Id) => void): void =>
    section(
      name,
      (id) => graphic(id) || kind(id) === 'text',
      (b, id, p) => {
        const on = B.getBool(id, property);
        b.Section(name, {
          title,
          collapsed: true,
          suffix: {
            icon: on ? 'eye' : 'eyeOff',
            tooltip: on ? 'Turn off' : 'Turn on',
            isActive: on,
            onClick: () => {
              B.setBool(id, property, !on);
              if (!on) {
                ui.setGlobalStateValue(`nle.section.${name}`, true);
              }
            },
          },
          children: () => {
            if (on) {
              rows(p, id);
            } else {
              b.Text('off', { content: 'Off' });
            }
          },
        });
      },
    );
  const { section, graphic, mediaFill, kind, visual } = inspectorKit(sdk);

  section(
    'fill',
    (id) => B.supportsFill(id) && visual(id) && !mediaFill(id),
    (b, id, p) => {
      const f = B.getFill(id);
      if (f === null) {
        return;
      }
      const type = B.getType(f).slice(13);
      const on = B.isFillEnabled(id);
      b.Section('fill', {
        title: 'Fill',
        suffix: {
          icon: on ? 'eye' : 'eyeOff',
          tooltip: on ? 'Turn off' : 'Turn on',
          onClick: () => B.setFillEnabled(id, !on),
        },
        children: () => {
          if (graphic(id)) {
            b.Select('type', {
              inputLabel: 'Type',
              value: type,
              values: [
                { id: 'fill/color', label: 'Solid' },
                { id: 'fill/gradient/linear', label: 'Linear gradient' },
                { id: 'fill/gradient/radial', label: 'Radial gradient' },
              ],
              setValue: (v) => B.setFill(id, B.createFill(v as string, true)),
            });
          }
          if (type === 'fill/color') {
            p(f, 'fill/color/value', { label: 'Color' });
            return;
          }
          const stops = B.getGradientColorStops(f, 'fill/gradient/colors');
          const put = (s: typeof stops): void => B.setGradientColorStops(f, 'fill/gradient/colors', s);
          const change = (i: number, part: Partial<(typeof stops)[0]>): void =>
            put(stops.map((x, j) => (j === i ? { ...x, ...part } : x)));
          stops.forEach((s, i) => {
            b.ColorInput(`color${i}`, {
              inputLabel: `Stop ${i + 1}`,
              value: s.color,
              setValue: (color) => change(i, { color }),
              suffix:
                stops.length > 2
                  ? {
                      icon: 'close',
                      tooltip: 'Remove stop',
                      onClick: () => put(stops.filter((_, j) => j !== i)),
                    }
                  : undefined,
            });
            b.Slider(`at${i}`, {
              inputLabel: 'Position',
              value: s.stop * 100,
              min: 0,
              max: 100,
              setValue: (v) => change(i, { stop: v / 100 }),
            });
          });
          b.Button('add', {
            label: 'Add stop',
            icon: 'plus',
            onClick: () => put([...stops, { ...stops[stops.length - 1]!, stop: 1 }]),
          });
          for (const k of Object.keys(propertiesOf(type))) {
            p(f, k, { factor: 100, unit: '%' });
          }
        },
      });
    },
  );
  section(
    'points',
    (id) => E.figures.is(id) && B.isAllowedByScope(id, 'layer/resize'),
    (b, id) => {
      const open = ui.getGlobalStateValue<Id | null>('nle.path', null) === id;
      const plain = B.getType(B.getShape(id)!).endsWith('/vector_path');
      const f = B.getFill(id);
      const svg =
        f !== null &&
        B.getType(f).endsWith('/image') &&
        /^data:image\/svg|\.svg($|[?#])/i.test(B.getString(f, 'fill/image/imageFileURI'));
      if (mediaFill(id) && !plain && !svg) {
        return;
      }
      b.Section('points', {
        title: 'Points',
        collapsed: true,
        children: () => {
          if (svg) {
            b.Button('explode', {
              label: 'Turn into shapes to edit',
              icon: 'pen',
              onClick: async () => {
                try {
                  const g = await E.figures.explode(id);
                  B.select(g);
                  engine.editor.addUndoStep();
                } catch (e) {
                  report(sdk, e);
                }
              },
            });
            return;
          }
          b.Button('edit', {
            label: open ? 'Done' : 'Edit the points',
            icon: open ? 'check' : 'pen',
            isActive: open,
            about: 'Click the line to add a point, double-click one to round it, Delete removes it',
            onClick: () => {
              if (!open) {
                E.figures.toPath(id);
              }
              ui.setGlobalStateValue('nle.path', open ? null : id);
            },
          });
        },
      });
    },
  );
  section('shape', graphic, (b, id, p) => {
    const s = B.getShape(id);
    const type = s === null ? '' : B.getType(s).slice(13);
    if (s === null || type === 'shape/line' || type === 'shape/ellipse') {
      return;
    }
    b.Section('shape', {
      title: 'Shape',
      children: () => {
        if (type === 'shape/rect') {
          p(s, 'shape/rect/cornerRadiusTL', {
            label: 'Corners',
            also: ['TR', 'BL', 'BR'].map((c) => `shape/rect/cornerRadius${c}`),
          });
        } else {
          for (const k of Object.keys(propertiesOf(type))) {
            p(s, k, { slider: k.endsWith('Diameter') });
          }
        }
      },
    });
  });
  toggled('stroke', 'Stroke', 'stroke/enabled', (p, id) => {
    p(id, 'stroke/color', { label: 'Color' });
    p(id, 'stroke/width', { label: 'Width' });
    if (graphic(id)) {
      p(id, 'stroke/style');
      p(id, 'stroke/position');
      p(id, 'stroke/cornerGeometry', { label: 'Corners' });
    }
  });
  toggled('shadow', 'Shadow', 'dropShadow/enabled', (p, id) => {
    p(id, 'dropShadow/color', { label: 'Color' });
    p(id, 'dropShadow/offset/x', { label: 'Offset X' });
    p(id, 'dropShadow/offset/y', { label: 'Offset Y' });
    p(id, 'dropShadow/blurRadius/x', { label: 'Blur', also: ['dropShadow/blurRadius/y'] });
  });
  section(
    'modifiers',
    (id) => graphic(id) && !mediaFill(id),
    (b, id, p) => {
      const list = B.getModifiers(id);
      const has = (t: string): boolean => list.some((m) => B.getType(m).endsWith(`/${t}`));
      b.Section('modifiers', {
        title: 'Path and repeat',
        collapsed: !list.length,
        children: () => {
          if (!has('trim')) {
            b.Button('trim', {
              label: 'Trim path',
              icon: 'curve',
              onClick: () => {
                B.appendModifier(id, B.createModifier('trim', true));
                B.setStrokeEnabled(id, true);
              },
            });
          }
          if (!has('repeater')) {
            b.Button('repeat', {
              label: 'Repeat',
              icon: 'copy',
              onClick: () => B.appendModifier(id, B.createModifier('repeater', true)),
            });
          }
          list.forEach((m, i) => {
            const type = B.getType(m).slice(13);
            b.Section(`mod.${m}`, {
              title: words(type),
              suffix: { icon: 'trash', tooltip: 'Remove', onClick: () => B.removeModifier(id, i) },
              children: () => {
                for (const k of Object.keys(propertiesOf(type))) {
                  p(
                    m,
                    k,
                    k.endsWith('rotation')
                      ? { factor: DEG, unit: '°' }
                      : /trim|Opacity|scale/.test(k)
                        ? { factor: 100, unit: '%' }
                        : {},
                  );
                }
              },
            });
          });
        },
      });
    },
  );
}
