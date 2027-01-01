import { inspectorKit } from '../../editor/inspector/inspector-kit';
import { DEG } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { nameOfComponent } from './reusable-clips';

export function mediaInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const { section, mediaFill, graphic, kind, more } = inspectorKit(sdk);

  section(
    'lottie',
    (id) => {
      const f = graphic(id) ? B.getFill(id) : null;
      return f !== null && B.getType(f).endsWith('fill/lottie');
    },
    (b, id, p) => {
      const f = B.getFill(id)!;
      b.Section('lottie', {
        title: 'Animation file',
        children: () => {
          p(f, 'fill/lottie/speed', { label: 'Speed', factor: 100, unit: '%', step: 5, slider: false });
          p(f, 'fill/lottie/looping', { label: 'Loop' });
        },
      });
    },
  );
  section(
    'media',
    (id) => E.mediaOf(id) !== null,
    (b, id, p) =>
      b.Section('playback', {
        title: 'Playback',
        children: () => {
          const m = E.mediaOf(id)!;
          p(m, 'playback/volume', { label: 'Volume', factor: 100, step: 1 });
          const extra = (): void => {
            b.Checkbox('mute', {
              inputLabel: 'Mute',
              value: B.isMuted(m),
              setValue: (v) => B.setMuted(m, v),
            });
          };
          if (ui.level === 2) {
            extra();
          }
          if (ui.hasFeature('speed')) {
            if (E.animated(m, 'playback/speed')) {
              p(m, 'playback/speed', { label: 'Speed', factor: 100, step: 1, unit: '%', slider: false });
              b.Button('steady', {
                label: 'Remove the speed ramp',
                icon: 'close',
                onClick: () => E.setSpeed(id, 1),
              });
            } else {
              b.Slider('speed', {
                inputLabel: 'Speed',
                value: B.getPlaybackSpeed(m),
                min: 0.1,
                max: 10,
                step: 0.05,
                setValue: (v) => E.setSpeed(id, v),
                suffix:
                  !ui.hasFeature('keyframes') || (ui.model.phone && ui.level < 2)
                    ? undefined
                    : {
                        quiet: ui.level < 2,
                        icon: 'key',
                        tooltip: 'Ramp speed with keyframes',
                        onClick: () => E.key(m, 'playback/speed'),
                      },
              });
            }
          }
          const ramp = (): void => {
            if (ui.hasFeature('speed')) {
              b.Select('ramp', {
                inputLabel: 'Ramp',
                value: '',
                values: [
                  { id: '', label: 'Choose…' },
                  { id: 'slow-middle', label: 'Slow in the middle' },
                  { id: 'fast-middle', label: 'Fast in the middle' },
                  { id: 'ease-in', label: 'Slow to fast' },
                  { id: 'ease-out', label: 'Fast to slow' },
                  { id: 'pulse', label: 'Pulse' },
                ],
                setValue: (v) => {
                  if (v) {
                    E.cuts.ramp(id, v as 'pulse');
                  }
                },
              });
            }
            if (ui.hasFeature('speed')) {
              b.Checkbox('reverse', {
                inputLabel: 'Play backwards',
                value: B.isReversed(m),
                setValue: (v) => E.reverse(id, v),
              });
              if (B.getPlaybackSpeed(m) !== 1 || E.animated(m, 'playback/speed')) {
                b.Checkbox('pitch', {
                  inputLabel: 'Keep pitch',
                  value: B.isKeepPitch(m),
                  setValue: (v) => {
                    for (const c of E.cuts.linked(id)) {
                      const x = E.mediaOf(c);
                      if (x !== null) {
                        B.setKeepPitch(x, v);
                      }
                    }
                  },
                });
              }
            }
            if (kind(id) === 'graphic' && (ui.hasFeature('freezeFrame') || ui.hasFeature('detachAudio'))) {
              b.ButtonGroup('av', {
                children: () => {
                  if (ui.hasFeature('freezeFrame')) {
                    b.Button('freeze', {
                      label: 'Freeze frame',
                      onClick: () => sdk.commands.run('clip.freeze', { clip: id }),
                    });
                  }
                  if (ui.hasFeature('detachAudio')) {
                    b.Button('detach', {
                      label: 'Detach audio',
                      isDisabled: B.isMuted(m),
                      onClick: () => sdk.commands.run('clip.detach-audio', { clips: [id] }),
                    });
                  }
                },
              });
            }
          };
          if (ui.level === 2) {
            ramp();
          }
          if (ui.hasFeature('fades')) {
            p(m, 'playback/fadeIn/duration', { label: 'Fade in', step: 0.1, unit: 's' });
            p(m, 'playback/fadeOut/duration', { label: 'Fade out', step: 0.1, unit: 's' });
          }
          more(b, 'playback', () => {
            if (ui.level < 2) {
              extra();
              ramp();
            }
            b.Checkbox('loop', {
              inputLabel: 'Loop',
              value: B.isLooping(m),
              setValue: (v) => B.setLooping(m, v),
            });
          });
        },
      }),
  );
  section(
    'component',
    (id) => engine.components.around(id) !== null,
    (b, id) => {
      const C = engine.components;
      const { top: clip, main } = C.around(id)!;
      const copies = C.instances(main).length;
      const name = nameOfComponent(sdk, main);
      const run = (command: string) => () => sdk.commands.run(command, { clip });
      b.Section('component', {
        title: clip === main ? 'Original' : 'Copy',
        children: () => {
          if (clip === main) {
            b.Text('what', {
              content: copies
                ? `${copies === 1 ? 'One copy follows' : `${copies} copies follow`} what you change here.`
                : 'Copies you make of this will follow what you change here.',
            });
            b.Button('add', {
              label: 'Add a copy',
              icon: 'reuse',
              onClick: () => sdk.commands.run('component.add', { component: main }),
            });
            b.Button('stop', {
              label: 'Stop reusing it',
              variant: 'plain',
              onClick: run('component.release'),
            });
            return;
          }
          const restyled = C.restyled(clip);
          const changed = C.changes(clip).length > 0;
          b.Text('what', { content: `Follows “${name}”.${restyled ? ' It looks different here.' : ''}` });
          if (restyled) {
            b.Button('push', {
              label: 'Use this look everywhere',
              icon: 'reuse',
              color: 'accent',
              tooltip: 'Changes the original and every copy. Their words stay',
              onClick: run('component.push'),
            });
          }
          b.Button('original', {
            label: B.getParent(main) === null ? 'Put the original on the timeline' : 'Go to the original',
            onClick: run('component.original'),
          });
          if (changed) {
            b.Button('reset', {
              label: 'Undo the changes here',
              variant: 'plain',
              tooltip: 'Back to how the original is, words included',
              onClick: run('component.reset'),
            });
          }
          b.Button('detach', { label: 'Stop following', variant: 'plain', onClick: run('component.detach') });
        },
      });
    },
  );
  section('crop', mediaFill, (b, id, p) =>
    b.Section('crop', {
      title: 'Crop',
      collapsed: true,
      children: () => {
        b.Select('fit', {
          inputLabel: 'Fit',
          value: B.getContentFillMode(id),
          values: [
            { id: 'Cover', label: 'Fill the box' },
            { id: 'Contain', label: 'Show it all' },
            { id: 'Crop', label: 'Custom' },
          ],
          setValue: (v) => B.setContentFillMode(id, v as 'Crop'),
        });
        if (B.getContentFillMode(id) !== 'Crop') {
          return;
        }
        p(id, 'crop/scaleRatio', { label: 'Zoom', factor: 100, unit: '%' });
        p(id, 'crop/translationX', { label: 'Move X', factor: 100, unit: '%' });
        p(id, 'crop/translationY', { label: 'Move Y', factor: 100, unit: '%' });
        p(id, 'crop/rotation', { label: 'Rotate', factor: DEG, unit: '°' });
        b.Button('reset', { label: 'Reset', onClick: () => B.resetCrop(id) });
      },
    }),
  );
}
