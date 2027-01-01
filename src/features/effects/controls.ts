import type { Mixframe } from '../../editor/sdk';

export function effectsControls(sdk: Mixframe): void {
  const { ui } = sdk;

  /** Effects, transitions and animations behind one button. */
  ui.registerComponent('nle.dock.looks', ({ builder: b }) => {
    const open = ui.isPanelOpen('ly.img.panel.assetLibrary', { payload: { key: 'looks' } });
    b.Button('looks', {
      icon: 'effects',
      label: 'Effects',
      isActive: open,
      variant: 'plain',
      onClick: () =>
        open
          ? ui.closePanel('ly.img.panel.assetLibrary')
          : ui.openPanel('ly.img.panel.assetLibrary', {
              position: 'left',
              payload: { key: 'looks', title: 'Effects' },
            }),
    });
  });
}
