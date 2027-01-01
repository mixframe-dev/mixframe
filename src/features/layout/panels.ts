import type { Mixframe } from '../../editor/sdk';
import type { SceneCommandContext as CommandContext } from '../../scene/command-context';

export function layoutPanels(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  // --- commands for what the interface does ---
  const some = (c: CommandContext): boolean | string =>
    c.engine.block.findAllSelected().length > 0 || 'Select a clip first';
  const act = (
    id: string,
    title: string,
    shortcut?: string,
    enabled?: (c: CommandContext) => boolean | string,
  ): void =>
    void sdk.commands.register({
      id,
      title,
      category: id.split('.')[0],
      params: {},
      ...(shortcut ? { shortcut } : {}),
      ...(enabled ? { enabled } : {}),
      run: () => sdk.actions.run(id),
    });

  // --- generate ---
  ui.registerComponent('nle.panel.dock', ({ builder: b, payload }) => {
    const { panel, label, icon, options } = payload as {
      panel: string;
      label: string;
      icon?: string;
      options?: object;
    };
    const open = ui.isPanelOpen(panel);
    b.Button(panel, {
      label,
      icon,
      variant: 'plain',
      isActive: open,
      onClick: () => (open ? ui.closePanel(panel) : ui.openPanel(panel, options)),
    });
  });
  act('video.playPause', 'Play or pause', 'Space');
  act('selection.split', 'Split at the playhead', 'S');
  act('selection.duplicate', 'Duplicate', '⌘D', some);
  act('selection.delete', 'Delete', '⌫', some);
  act('selection.group', 'Group', '⌘G', some);
  act('selection.ungroup', 'Ungroup', '⇧⌘G', some);
  act('selection.all', 'Select everything', '⌘A');
  act('selection.bringToFront', 'Bring to front', undefined, some);
  act('selection.sendToBack', 'Send to back', undefined, some);
  act('zoom.toFit', 'Fit the frame in view');
  act('timeline.zoom.fit', 'Fit the timeline in view', '⇧Z');
  act('preview', 'Preview full screen');
  act('saveScene', 'Save', '⌘S');
  act('exportDesign', 'Export video');
  act('importScene', 'Open a project file');
  act('timeline.pick', 'Import a timeline from another editor');
  act('timeline.handoff', 'Export the timeline for another editor');
  act('media.panel', 'Show the media files');
  act('history.undo', 'Undo', '⌘Z', () => engine.editor.canUndo() || 'There is nothing to undo');
  act('history.redo', 'Redo', '⇧⌘Z', () => engine.editor.canRedo() || 'There is nothing to redo');
}
