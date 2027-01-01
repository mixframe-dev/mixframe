import { inspectorKit } from '../../editor/inspector/inspector-kit';
import { DEG } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function masksInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const { section } = inspectorKit(sdk);

  section(
    'masks',
    (id) => B.supportsModifiers(id),
    (b, id, p) => {
      const list = E.masks.list(id);
      const open = ui.getGlobalStateValue<{ clip: Id; mask: Id } | null>('nle.mask', null)?.mask;
      const show = (mask: Id | null, pen = false): void => {
        ui.setGlobalStateValue('nle.mask', mask === null ? null : { clip: id, mask });
        ui.setGlobalStateValue('nle.mask.drawing', pen);
      };
      const k = (n: string): string => `modifier/mask/${n}`;
      const busy = ui.getGlobalStateValue<{ mask: Id; done: number; stop: AbortController } | null>(
        'nle.mask.tracking',
        null,
      );
      const video = E.mediaOf(id) !== null;
      b.Section('masks', {
        title: 'Masks',
        collapsed: !list.length,
        children: () => {
          b.ButtonGroup('add', {
            children: () => {
              b.Button('pen', {
                icon: 'pen',
                label: 'Pen',
                onClick: () => show(E.masks.add(id, 'path'), true),
              });
              b.Button('ellipse', {
                icon: 'ellipse',
                tooltip: 'Ellipse',
                onClick: () => show(E.masks.add(id, 'ellipse')),
              });
              b.Button('rectangle', {
                icon: 'rectangle',
                tooltip: 'Rectangle',
                onClick: () => show(E.masks.add(id, 'rectangle')),
              });
            },
          });
          list.forEach((m, i) =>
            b.Section(`mask.${m}`, {
              title: `Mask ${i + 1}`,
              suffix: {
                icon: 'trash',
                tooltip: 'Remove',
                onClick: () => {
                  E.masks.remove(id, m);
                  if (open === m) {
                    show(null);
                  }
                },
              },
              children: () => {
                b.Button('edit', {
                  label: open === m ? 'Done' : 'Edit on the picture',
                  icon: open === m ? 'check' : 'pen',
                  isActive: open === m,
                  onClick: () => show(open === m ? null : m),
                });
                p(m, k('mode'), { label: 'Mode' });
                p(m, k('feather'), { label: 'Feather', max: 300, step: 1 });
                p(m, k('expansion'), { label: 'Expand', min: -200, max: 200, step: 1 });
                p(m, k('opacity'), { label: 'Opacity', factor: 100 });
                p(m, k('inverted'), { label: 'Invert' });
                const keyed = E.keyAtPlayhead(m, k('path'));
                b.Button('shape', {
                  label: keyed ? 'Remove shape keyframe' : 'Keyframe the shape',
                  icon: keyed ? 'keyOn' : 'key',
                  isActive: E.animated(m, k('path')),
                  onClick: () => E.toggleKey(m, k('path')),
                });
                if (video) {
                  const follow = async (direction: 'forward' | 'backward' | 'both'): Promise<void> => {
                    const stop = new AbortController();
                    const state = (done: number): void =>
                      ui.setGlobalStateValue('nle.mask.tracking', { mask: m, done, stop });
                    state(0);
                    try {
                      const r = await E.masks.track(id, m, {
                        direction,
                        signal: stop.signal,
                        progress: state,
                      });
                      engine.editor.addUndoStep();
                      if (r.lostAt !== null) {
                        ui.showNotification({
                          type: 'warning',
                          message: `Lost it at ${r.lostAt.toFixed(2)} s. Move the mask back into place there and track on`,
                        });
                      }
                    } finally {
                      ui.setGlobalStateValue('nle.mask.tracking', null);
                    }
                  };
                  if (busy?.mask === m) {
                    b.Button('stop', {
                      label: `Tracking ${Math.round(busy.done * 100)}%  Stop`,
                      isLoading: true,
                      onClick: () => busy.stop.abort(),
                    });
                  } else {
                    b.ButtonGroup('track', {
                      inputLabel: 'Track',
                      children: () => {
                        b.Button('back', {
                          icon: 'back',
                          tooltip: 'Track backward',
                          isDisabled: !!busy,
                          onClick: () => follow('backward'),
                        });
                        b.Button('both', {
                          label: 'Both ways',
                          isDisabled: !!busy,
                          onClick: () => follow('both'),
                        });
                        b.Button('on', {
                          icon: 'forwardArrow',
                          tooltip: 'Track forward',
                          isDisabled: !!busy,
                          onClick: () => follow('forward'),
                        });
                      },
                    });
                  }
                }
                b.Section(`place.${m}`, {
                  title: 'Place',
                  collapsed: true,
                  children: () => {
                    p(m, k('x'), { label: 'Move X', factor: 100, unit: '%' });
                    p(m, k('y'), { label: 'Move Y', factor: 100, unit: '%' });
                    p(m, k('scaleX'), {
                      label: 'Scale',
                      factor: 100,
                      unit: '%',
                      slider: false,
                      also: [k('scaleY')],
                    });
                    p(m, k('rotation'), { label: 'Rotation', factor: DEG, unit: '°' });
                  },
                });
              },
            }),
          );
          if (video && list.length && sdk.providers.list('video-inpaint').length) {
            b.Button('fill', {
              label: 'Replace this area with a model',
              icon: 'spark',
              onClick: () => {
                ui.setGlobalStateValue('nle.generate.clip', id);
                ui.setGlobalStateValue('nle.generate.type', 'video-inpaint');
                ui.openPanel('nle.panel.generate', { position: 'left', payload: { title: 'Generate' } });
              },
            });
          }
        },
      });
    },
  );
}
