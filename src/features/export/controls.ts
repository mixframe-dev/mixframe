import { report } from '../../editor/components/builder';
import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';
import { exportWith } from './export-with';

const FORMATS = [
  ['video/mp4', 'MP4 video'],
  ['video/webm', 'WebM video'],
  ['image/gif', 'GIF, no sound'],
  ['audio/mpeg', 'MP3 audio'],
  ['audio/wav', 'WAV audio'],
  ['image/png', 'PNG of this frame'],
  ['image/jpeg', 'JPEG of this frame'],
] as const;
const PICTURES = [
  ['image/png', 'PNG'],
  ['image/jpeg', 'JPEG'],
  ['image/webp', 'WebP'],
] as const;

const PSD = 'image/vnd.adobe.photoshop';

export function exportControls(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  const B = engine.block;
  const { page } = barKit(sdk);

  ui.registerComponent(
    ['ly.img.exportVideo.navigationBar', 'ly.img.exportImage.navigationBar'],
    ({ builder: b, state }) => {
      const p = page();
      if (p === null) {
        return;
      }
      const w = B.getWidth(p);
      const h = B.getHeight(p);
      const short = Math.min(w, h);
      const { still } = engine.runtime.evaluator;
      const format = state<string>('format', still ? 'image/png' : 'video/mp4');
      const size = state('size', short);
      const only = state('only', true);
      const scale = state('scale', 1);
      const quality = state('quality', 0.9);
      const where = state<string>('where', 'service');
      const empty = still ? !B.getChildren(p).length : B.getDuration(p) <= 0;
      b.Dropdown('export', {
        label: 'Export',
        color: 'accent',
        showIndicator: false,
        isDisabled: empty,
        tooltip: empty ? (still ? 'Open a picture first' : 'Add something to the timeline first') : undefined,
        children: ({ close }) => {
          const moving = format.value === 'image/gif';
          const kind = moving ? 'gif' : format.value.split('/')[0]!;
          const away = kind === 'video' && !!sdk.config.render;
          if (away) {
            b.Select('where', {
              inputLabel: 'Render',
              value: where.value,
              setValue: (v) => where.setValue(v as string),
              values: [
                { id: 'service', label: 'On the server' },
                { id: 'device', label: 'On this device' },
              ],
            });
          }
          b.Select('format', {
            inputLabel: 'Format',
            value: format.value,
            setValue: (v) => format.setValue(v as string),
            values: [
              ...(still ? PICTURES : FORMATS),
              ...(still && sdk.actions.get('psd.export') ? [[PSD, 'Photoshop, with layers'] as const] : []),
            ].map(([id, label]) => ({ id, label })),
          });
          if (kind !== 'audio' && !moving && !still) {
            b.Select('size', {
              inputLabel: 'Size',
              value: String(size.value),
              setValue: (v) => size.setValue(Number(v)),
              values: [...new Set([2160, 1440, 1080, 720, 480, short])]
                .sort((x, y) => y - x)
                .map((n) => ({ id: String(n), label: `${n}p${n === short ? ' (project)' : ''}` })),
            });
          }
          if (still && format.value !== PSD) {
            b.Select('scale', {
              inputLabel: 'Size',
              value: String(scale.value),
              setValue: (v) => scale.setValue(Number(v)),
              values: [0.25, 0.5, 1, 2, 3].map((k) => ({
                id: String(k),
                label: `${Math.round(w * k)} × ${Math.round(h * k)}${k === 1 ? '' : ` (${k * 100}%)`}`,
              })),
            });
            if (format.value !== 'image/png') {
              b.Slider('quality', {
                inputLabel: 'Quality',
                value: Math.round(quality.value * 100),
                min: 10,
                max: 100,
                step: 1,
                setValue: (v) => quality.setValue(v / 100),
              });
            }
          }
          const range = !still && engine.block.isValid(p) ? sdk.edits.cuts.range : null;
          const part =
            range && only.value && kind !== 'image'
              ? { timeOffset: range.start, duration: range.end - range.start }
              : {};
          if (range && kind !== 'image') {
            b.Checkbox('only', {
              inputLabel: 'Only between in and out',
              value: only.value,
              setValue: only.setValue,
            });
          }
          b.Button('go', {
            label: {
              gif: 'Export GIF',
              video: 'Export video',
              image: still ? 'Export picture' : 'Export frame',
              audio: 'Export audio',
            }[kind],
            color: 'accent',
            onClick: () => {
              close();
              if (format.value === PSD) {
                void sdk.actions.run('psd.export').catch((e: unknown) => report(sdk, e));
                return;
              }
              const k = still ? scale.value : size.value / short;
              void sdk.actions
                .run('exportDesign', {
                  mimeType: format.value,
                  ...(still && format.value !== 'image/png' ? { quality: quality.value } : {}),
                  ...part,
                  ...(kind === 'audio'
                    ? {}
                    : moving
                      ? { targetWidth: Math.min(w * k, 640) }
                      : { targetWidth: w * k, targetHeight: h * k }),
                  ...(away ? { where: where.value } : {}),
                })
                .catch((e: Error) => {
                  if (e.name !== 'AbortError' && !sdk.exports.items.some((i) => i.error === e.message)) {
                    report(sdk, e);
                  }
                });
            },
          });
          if (!still && ui.hasFeature('otherEditors')) {
            b.Separator('hand');
          }
          if (!still && ui.hasFeature('otherEditors')) {
            b.Button('handoff', {
              label: 'Timeline for another editor…',
              icon: 'export',
              variant: 'plain',
              labelAlignment: 'left',
              onClick: () => {
                close();
                ui.openPanel('nle.panel.handoff', {
                  position: 'left',
                  payload: { title: 'Export timeline' },
                });
              },
            });
          }
          if (sdk.exporters.length) {
            b.Separator('more');
          }
          for (const e of sdk.exporters) {
            b.Button(`plugin.${e.id}`, {
              label: e.label,
              icon: 'export',
              variant: 'plain',
              labelAlignment: 'left',
              onClick: async () => {
                close();
                await exportWith(sdk, e);
              },
            });
          }
        },
      });
    },
  );
}
