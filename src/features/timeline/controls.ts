import type { ButtonOptions } from '../../editor/components/builder';
import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';
import type { Feature } from '../../editor/state/presets';

export function timelineControls(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const some = (): boolean => B.findAllSelected().length > 0;
  const { run, button, page } = barKit(sdk);

  button('nle.timeline.adjustment', () => ({
    icon: 'layer',
    tooltip: 'Add an adjustment layer',
    about: 'Color and effects on it change every clip below',
    onClick: () => {
      const now = E.now();
      const p = page()!;
      engine.store.select([E.adjustment(now, Math.max(1, Math.min(5, B.getDuration(p) - now || 5)))]);
    },
  }));
  ui.registerComponent('nle.timeline.tool', ({ builder: b }) =>
    ui.model.phone
      ? undefined
      : b.Dropdown('tool', {
          icon: 'settings',
          tooltip: 'Timeline settings',
          about: 'How the timeline behaves while you edit',
          variant: 'plain',
          showIndicator: false,
          children: () => {
            b.Checkbox('sound', {
              inputLabel: 'Put a video’s sound on its own track',
              value: engine.editor.getSetting<boolean>('timeline/separateAudio'),
              setValue: (v) => engine.editor.setSetting('timeline/separateAudio', v),
            });
            b.Checkbox('together', {
              inputLabel: 'Ripple all tracks',
              value: engine.editor.getSetting<boolean>('timeline/rippleAll'),
              setValue: (v) => engine.editor.setSetting('timeline/rippleAll', v),
            });
          },
        }),
  );
  /** What the advanced bar spells out as buttons, in words. */
  ui.registerComponent('nle.timeline.more', ({ builder: b }) =>
    b.Dropdown('more', {
      label: ui.model.phone ? undefined : 'Tools',
      icon: 'tools',
      tooltip: 'Tools',
      variant: 'plain',
      isActive: ui.getGlobalStateValue('nle.tool', 'select') !== 'select',
      children: ({ close }) => {
        const h = (f: Feature): boolean => ui.hasFeature(f);
        const item = (
          id: string,
          label: string,
          icon: string,
          go: () => unknown,
          o: Partial<ButtonOptions> = {},
        ): void =>
          b.Button(id, {
            label,
            icon,
            variant: 'plain',
            labelAlignment: 'left',
            ...o,
            onClick: async () => {
              close();
              await go();
            },
          });
        const panel = (id: string, title: string) => () =>
          ui.isPanelOpen(id) ? ui.closePanel(id) : ui.openPanel(id, { position: 'left', payload: { title } });
        if (h('duplicate')) {
          item('duplicate', 'Duplicate', 'copy', run('selection.duplicate'), {
            shortcut: sdk.shortcuts.label('selection.duplicate'),
            isDisabled: !some(),
          });
        }
        if (h('freezeFrame')) {
          item(
            'freeze',
            'Freeze this frame',
            'pause',
            () => {
              const id = B.findAllSelected().find(
                (x) => E.mediaOf(x) !== null && !B.getType(x).endsWith('/audio'),
              );
              return id === undefined ? undefined : sdk.commands.run('clip.freeze', { clip: id });
            },
            {
              isDisabled: !B.findAllSelected().some(
                (x) => E.mediaOf(x) !== null && !B.getType(x).endsWith('/audio'),
              ),
            },
          );
        }
        if (h('adjustmentLayers')) {
          item('adjustment', 'Add an adjustment layer', 'layer', () => sdk.commands.run('clip.adjustment'));
        }
        if (h('markers')) {
          item('marker', 'Add a marker', 'plus', () => sdk.commands.run('marker.add'), {
            shortcut: sdk.shortcuts.label('marker.add'),
          });
        }
        if (h('mixer')) {
          item('mixer', 'Mixer', 'mixer', run('mixer.toggle'), {
            isActive: ui.getGlobalStateValue('nle.mixer', false),
          });
        }
        if (h('scopes') && !ui.model.phone) {
          item('scopes', 'Scopes', 'scope', panel('nle.panel.scopes', 'Scopes'));
        }
        if (h('trimTools') && !ui.model.phone) {
          b.Separator('trim');
          for (const x of sdk.pointerTools) {
            item(`tool.${x.id}`, x.label, x.icon, () => sdk.usePointerTool(x.id), {
              shortcut: sdk.shortcuts.label(`tool.${x.id}`),
              tooltip: x.label,
              about: x.about,
              isActive: sdk.pointerTool === x.id,
            });
          }
        }
        b.Separator('view');
        if (h('keyframes')) {
          b.Checkbox('lanes', {
            inputLabel: 'Show keyframes',
            value: ui.getGlobalStateValue('nle.timeline.lanes', false),
            setValue: (v) => ui.setGlobalStateValue('nle.timeline.lanes', v),
          });
        }
        if (h('snapping')) {
          b.Checkbox('snap', {
            inputLabel: 'Snapping',
            value: engine.editor.getSetting<boolean>('timeline/snap'),
            setValue: (v) => {
              engine.editor.setSetting('timeline/snap', v);
              engine.editor.setSetting('canvas/snap', v);
            },
          });
        }
        if (h('loop')) {
          b.Checkbox('loop', {
            inputLabel: 'Loop playback',
            value: engine.runtime.looping,
            setValue: (v) => {
              engine.runtime.setLoop(v);
              sdk.invalidate();
            },
          });
        }
      },
    }),
  );
  button('ly.img.video.timeline.split', () => ({
    icon: 'split',
    ...(ui.level < 2 && !ui.model.phone ? { label: 'Split' } : {}),
    tooltip: 'Split at the playhead',
    about: 'Cuts the selected clips in two, or every clip under the playhead when none is selected',
    shortcut: sdk.shortcuts.label('selection.split'),
    onClick: run('selection.split'),
  }));
  button('ly.img.video.timeline.duplicate', () => ({
    icon: 'copy',
    tooltip: 'Duplicate',
    shortcut: sdk.shortcuts.label('selection.duplicate'),
    isDisabled: !some(),
    onClick: run('selection.duplicate'),
  }));
  button('ly.img.video.timeline.delete', () => ({
    icon: 'trash',
    tooltip: 'Delete',
    shortcut: sdk.shortcuts.label('selection.delete'),
    isDisabled: !some(),
    onClick: run('selection.delete'),
  }));
  button('ly.img.video.timeline.keyframes', () => {
    const on = ui.getGlobalStateValue('nle.timeline.lanes', ui.level === 2);
    return {
      icon: 'curve',
      tooltip: on ? 'Hide keyframes' : 'Show keyframes',
      about:
        'The animation of the selected clip, under its track. Drag points to retime them, or open a curve to shape the movement',
      shortcut: sdk.shortcuts.label('keyframes.toggle'),
      isActive: on,
      onClick: () => ui.setGlobalStateValue('nle.timeline.lanes', !on),
    };
  });
  button('ly.img.video.timeline.snap', () => {
    const on = engine.editor.getSetting<boolean>('timeline/snap');
    return {
      icon: 'magnet',
      tooltip: on ? 'Snapping is on' : 'Snapping is off',
      about: 'Clips stick to cuts, markers and the playhead while you drag',
      shortcut: sdk.shortcuts.label('snap.toggle'),
      isActive: on,
      onClick: () => {
        engine.editor.setSetting('timeline/snap', !on);
        engine.editor.setSetting('canvas/snap', !on);
      },
    };
  });
  ui.registerComponent('ly.img.video.timeline.zoom', ({ builder: b }) => {
    b.Button('out', {
      icon: 'zoomOut',
      tooltip: 'Zoom timeline out',
      shortcut: sdk.shortcuts.label('timeline.zoom.out'),
      variant: 'plain',
      onClick: run('timeline.zoom.out'),
    });
    if (!ui.model.phone) {
      b.Element('zoom-slider', {
        mount: (el) => {
          const i = document.createElement('input');
          const high = Math.log(600);
          const lowest = (): number =>
            Math.log(Math.min(2, ui.getGlobalStateValue('nle.timeline.fitted', 60)));
          const now = (): number =>
            ui.getGlobalStateValue('nle.timeline.scale', 0) ||
            ui.getGlobalStateValue('nle.timeline.fitted', 60);
          i.type = 'range';
          i.min = '0';
          i.max = '100';
          i.step = '0.5';
          i.className = 'zoomer-range';
          i.title = sdk.i18n.translate('Zoom the timeline');
          i.setAttribute('aria-label', i.title);
          el.append(i);
          i.oninput = () => {
            const low = lowest();
            ui.setGlobalStateValue(
              'nle.timeline.scale',
              Math.exp(low + (Number(i.value) / 100) * (high - low)),
            );
          };
          i.onkeydown = (e) => e.stopPropagation();
          let frame = 0;
          const draw = (): void => {
            frame = requestAnimationFrame(draw);
            const low = lowest();
            const v = String(Math.round(((Math.log(now()) - low) / (high - low)) * 200) / 2);
            if (i.value !== v) {
              i.value = v;
            }
            if (i.style.getPropertyValue('--at') !== `${v}%`) {
              i.style.setProperty('--at', `${v}%`);
              i.style.setProperty('--zero', '0%');
            }
          };
          draw();
          return () => cancelAnimationFrame(frame);
        },
      });
    }
    b.Button('in', {
      icon: 'zoomIn',
      tooltip: 'Zoom timeline in',
      shortcut: sdk.shortcuts.label('timeline.zoom.in'),
      variant: 'plain',
      onClick: run('timeline.zoom.in'),
    });
    b.Button('fit', {
      icon: 'fit',
      tooltip: 'Fit timeline',
      shortcut: sdk.shortcuts.label('timeline.zoom.fit'),
      variant: 'plain',
      onClick: run('timeline.zoom.fit'),
    });
  });
}
