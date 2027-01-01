import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';

export function viewerControls(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  const { button, run } = barKit(sdk);

  button('ly.img.preview.navigationBar', () => ({
    label: 'Preview',
    icon: 'play',
    variant: 'regular',
    onClick: run('preview'),
  }));
  // With the sequence viewer's own controls, the zoom sits among them.
  for (const where of ['navigationBar', 'canvasBar']) {
    ui.registerComponent(`ly.img.zoom.${where}`, ({ builder: b }) =>
      where === 'canvasBar' && ui.hasFeature('recordControls') && !ui.model.phone
        ? undefined
        : b.Dropdown('zoom', {
            label: `${Math.round(engine.scene.getZoomLevel() * 100)}%`,
            tooltip: 'Zoom',
            children: ({ close }) => {
              b.Button('fit', {
                label: 'Fit',
                variant: 'plain',
                labelAlignment: 'left',
                isActive: engine.scene.isFitted,
                onClick: async () => {
                  await sdk.actions.run('zoom.toFit');
                  close();
                },
              });
              for (const z of [0.25, 0.5, 1, 2]) {
                b.Button(`z${z}`, {
                  label: `${z * 100}%`,
                  variant: 'plain',
                  labelAlignment: 'left',
                  onClick: () => {
                    engine.scene.setZoomLevel(z);
                    close();
                  },
                });
              }
            },
          }),
    );
  }
}
