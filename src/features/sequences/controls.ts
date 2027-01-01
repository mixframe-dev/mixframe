import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';
import { SHAPES, sizeOf } from './frame-formats';

const RATIOS = SHAPES.map((x): [string, number, number] => {
  const { width, height } = sizeOf(x.ratio, 1080);
  return [x.id, width, height];
});

export function sequencesControls(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  const B = engine.block;
  const { page } = barKit(sdk);

  ui.registerComponent('ly.img.pageFormat.navigationBar', ({ builder: b }) => {
    const p = page();
    if (p === null) {
      return;
    }
    const w = B.getWidth(p);
    const h = B.getHeight(p);
    const now =
      RATIOS.find(([, x, y]) => Math.abs(x / y - w / h) < 0.01)?.[0] ?? `${Math.round(w)} × ${Math.round(h)}`;
    b.Dropdown('format', {
      label: now,
      tooltip: 'Frame size',
      children: ({ close }) => {
        for (const [r, x, y] of RATIOS) {
          b.Button(r, {
            label: `${r}   ${x} × ${y}`,
            variant: 'plain',
            labelAlignment: 'left',
            isActive: r === now,
            onClick: async () => {
              await sdk.actions.run('page.resize', x, y);
              close();
            },
          });
        }
      },
    });
  });
}
