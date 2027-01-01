import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';

export function historyControls(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  const { run } = barKit(sdk);

  ui.registerComponent('ly.img.undoRedo.navigationBar', ({ builder: b }) => {
    b.Button('undo', {
      icon: 'undo',
      tooltip: 'Undo',
      shortcut: sdk.shortcuts.label('history.undo'),
      variant: 'plain',
      isDisabled: !engine.editor.canUndo(),
      onClick: run('history.undo'),
    });
    b.Button('redo', {
      icon: 'redo',
      tooltip: 'Redo',
      shortcut: sdk.shortcuts.label('history.redo'),
      variant: 'plain',
      isDisabled: !engine.editor.canRedo(),
      onClick: run('history.redo'),
    });
  });
}
