import { inspectorKit } from '../../editor/inspector/inspector-kit';
import { DEG, values, NONE } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { BLEND_MODES } from '../../scene/document/schema';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function transformInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const { section, visual, kind, graphic, more } = inspectorKit(sdk);

  section('transform', visual, (b, id, p) =>
    b.Section('transform', {
      title: 'Transform',
      children: () => {
        const place = (): void => {
          p(id, 'position/x', { label: 'X' });
          p(id, 'position/y', { label: 'Y' });
          if (graphic(id)) {
            p(id, 'width');
            p(id, 'height');
          }
        };
        if (ui.level === 2) {
          place();
        }
        p(id, 'transform/scale/x', { label: 'Scale', factor: 100, unit: '%', also: ['transform/scale/y'] });
        p(id, 'rotation', { factor: DEG, unit: '°' });
        p(id, 'opacity', { factor: 100, step: 1 });
        more(b, 'transform', () => {
          if (ui.level < 2) {
            place();
          }
          if (!ui.hasFeature('blending')) {
            return;
          }
          b.Select('blend', {
            inputLabel: 'Blend',
            value: B.getBlendMode(id),
            values: values(BLEND_MODES.filter((m) => m !== 'PassThrough')),
            setValue: (v) => B.setBlendMode(id, v as 'Normal'),
          });
          b.ButtonGroup('flip', {
            inputLabel: 'Flip',
            children: () => {
              b.Button('x', {
                label: 'Horizontal',
                isActive: B.getFlipHorizontal(id),
                onClick: () => B.setFlipHorizontal(id, !B.getFlipHorizontal(id)),
              });
              b.Button('y', {
                label: 'Vertical',
                isActive: B.getFlipVertical(id),
                onClick: () => B.setFlipVertical(id, !B.getFlipVertical(id)),
              });
            },
          });
          b.Section('pivot', {
            title: 'Pivot and skew',
            collapsed: true,
            children: () => {
              p(id, 'transform/anchor/x', { label: 'Pivot X', factor: 100, unit: '%' });
              p(id, 'transform/anchor/y', { label: 'Pivot Y', factor: 100, unit: '%' });
              p(id, 'transform/skew', { label: 'Skew', factor: DEG, unit: '°' });
            },
          });
        });
      },
    }),
  );
  section(
    'layer',
    (id) => kind(id) === 'adjustment',
    (b, id, p) =>
      b.Section('layer', {
        title: 'Adjustment layer',
        children: () => {
          b.Text('what', { content: 'Color, effects and blur here change everything below this layer.' });
          p(id, 'opacity', { factor: 100, step: 1 });
        },
      }),
  );
  section('perspective', visual, (b, id, p) => {
    const on = B.getBool(id, 'pin/enabled');
    const used =
      on ||
      E.get<number>(id, 'tilt/x') !== 0 ||
      E.get<number>(id, 'tilt/y') !== 0 ||
      E.animated(id, 'tilt/x') ||
      E.animated(id, 'tilt/y');
    b.Section('perspective', {
      title: '3D tilt and corner pin',
      collapsed: !used,
      children: () => {
        p(id, 'tilt/x', { label: 'Tilt up, down', factor: DEG, unit: '°', min: -180, max: 180, step: 1 });
        p(id, 'tilt/y', { label: 'Turn left, right', factor: DEG, unit: '°', min: -180, max: 180, step: 1 });
        if (used && !on) {
          p(id, 'tilt/distance', { label: 'Camera distance', step: 0.1 });
        }
        b.Checkbox('pin', {
          inputLabel: 'Corner pin',
          value: on,
          setValue: (v) => B.setBool(id, 'pin/enabled', v as boolean),
        });
        if (!on) {
          return;
        }
        b.Text('how', { content: 'Drag the four corners in the picture.' });
        b.Section('corners', {
          title: 'Corners',
          collapsed: true,
          children: () => {
            for (const [c, label] of [
              ['topLeft', 'Top left'],
              ['topRight', 'Top right'],
              ['bottomRight', 'Bottom right'],
              ['bottomLeft', 'Bottom left'],
            ]) {
              p(id, `pin/${c}/x`, { label: `${label} X`, factor: 100, unit: '%' });
              p(id, `pin/${c}/y`, { label: `${label} Y`, factor: 100, unit: '%' });
            }
          },
        });
        b.Button('unpin', { label: 'Put the corners back', onClick: () => E.unpin(id) });
      },
    });
  });
  section('motionBlur', visual, (b, id, p) => {
    const on = B.getBool(id, 'motionBlur/enabled');
    b.Section('motionBlur', {
      title: 'Motion blur',
      collapsed: !on,
      suffix: {
        icon: on ? 'eye' : 'eyeOff',
        tooltip: on ? 'Turn off' : 'Turn on',
        isActive: on,
        onClick: () => {
          B.setBool(id, 'motionBlur/enabled', !on);
          if (!on) {
            ui.setGlobalStateValue('nle.section.motionBlur', true);
          }
        },
      },
      children: () => {
        if (on) {
          p(id, 'motionBlur/shutter', { label: 'Shutter', min: 0, max: 720, step: 5 });
        } else {
          b.Text('off', {
            content: 'Off. Turn it on to blur keyframed and animated movement like a camera would.',
          });
        }
      },
    });
  });
  section('matte', visual, (b, id) => {
    const m = B.getMatte(id);
    const page = engine.scene.getCurrentPage();
    const options: Id[] = [];
    const visit = (x: Id): void => {
      for (const c of B.getChildren(x)) {
        if (kind(c) === 'track') {
          visit(c);
        } else if (c !== id && visual(c)) {
          options.push(c);
        }
      }
    };
    if (page !== null) {
      visit(page);
    }
    b.Section('matte', {
      title: engine.runtime.evaluator.still ? 'Mask from another layer' : 'Mask',
      collapsed: m === null,
      children: () => {
        b.Select('source', {
          inputLabel: 'Use',
          value: String(m?.source ?? ''),
          values: [NONE, ...options.map((o) => ({ id: String(o), label: sdk.utils.generateBlockName(o) }))],
          setValue: (v) => B.setMatte(id, v ? Number(v) : null, m?.mode ?? 'Alpha'),
        });
        if (m) {
          b.Select('mode', {
            inputLabel: 'Mode',
            value: m.mode,
            values: [
              { id: 'Alpha', label: 'Its shape' },
              { id: 'AlphaInverted', label: 'Outside its shape' },
              { id: 'Luma', label: 'Its brightness' },
              { id: 'LumaInverted', label: 'Its darkness' },
            ],
            setValue: (v) => B.setMatte(id, m.source, v as 'Alpha'),
          });
        }
      },
    });
  });
}
