import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';

export function photoShortcuts(sdk: Mixframe): () => void {
  const { ui } = sdk;
  const { on } = shortcutKit(sdk);
  const some = (): boolean => {
    const page = sdk.engine.scene.getCurrentPage();
    return page !== null && sdk.engine.block.getChildren(page).length > 0;
  };
  on('image.open', () => sdk.actions.run('image.open'));
  on('image.rotate', () => sdk.commands.run('image.rotate'), some);
  on('library.toggle', () => {
    const id = 'ly.img.panel.assetLibrary';
    if (ui.isPanelOpen(id)) {
      ui.closePanel(id);
    } else {
      ui.openPanel(id, {
        position: 'left',
        payload: { key: 'media', entries: ['ly.img.media'], title: 'Images' },
      });
    }
  });

  // Space takes the hand for as long as it is held.
  let was: string | null = null;
  sdk.shortcuts.set({
    keys: 'Space',
    description: 'Hand, while held',
    when: () => ui.hasFeature('viewTools'),
    run: () => {
      if (was === null && sdk.pointerTool !== 'crop') {
        was = sdk.pointerTool;
        sdk.usePointerTool('hand');
      }
    },
  });
  const up = (e: KeyboardEvent): void => {
    if (e.code === 'Space' && was !== null) {
      sdk.usePointerTool(was);
      was = null;
    }
  };
  addEventListener('keyup', up);
  return () => removeEventListener('keyup', up);
}
