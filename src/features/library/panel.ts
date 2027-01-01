import type { Mixframe } from '../../editor/sdk';

export function libraryPanel(sdk: Mixframe): void {
  const { ui } = sdk;

  ui.addAssetLibraryEntry({
    id: 'ly.img.media',
    sourceIds: ['ly.img.video.upload', 'ly.img.image.upload', 'nle.generated', 'nle.search'],
    title: ({ sourceId }) =>
      sourceId === 'nle.generated'
        ? 'Generated'
        : sourceId === 'nle.search'
          ? 'Library'
          : sourceId?.includes('video')
            ? 'Video'
            : 'Images',
    icon: 'media',
    gridBackgroundType: 'cover',
    canAdd: (s) => s.startsWith('ly.'),
    canRemove: (s) => s !== 'nle.search',
  });
  ui.addAssetLibraryEntry({
    id: 'ly.img.audio',
    sourceIds: ['ly.img.audio.upload'],
    title: 'Audio',
    icon: 'audio',
    gridColumns: 1,
    canAdd: true,
    canRemove: true,
  });
  ui.registerPanel('ly.img.panel.assetLibrary', ({ builder, payload, cesdk }) => {
    if (payload?.key === 'looks') {
      const shelves = (
        [
          ['effects', 'ly.img.effect', 'Effects'],
          ['transitions', 'ly.img.transition', 'Transitions'],
          ['animations', 'ly.img.animation', 'Animate'],
        ] as const
      ).filter(([f]) => cesdk.ui.hasFeature(f));
      const now = cesdk.ui.getGlobalStateValue<string>('nle.looks', 'effects');
      const at = shelves.some(([f]) => f === now) ? now : shelves[0]?.[0];
      const list = (entry: string): void =>
        builder.Library(`library.${entry}`, { entries: [entry], searchable: entry !== 'ly.img.transition' });
      if (shelves.length === 1) {
        list(shelves[0]![1]);
      } else if (at) {
        builder.Tabs('looks', {
          value: at,
          setValue: (v) => cesdk.ui.setGlobalStateValue('nle.looks', v),
          tabs: shelves.map(([id, entry, label]) => ({ id, label, children: () => list(entry) })),
        });
      }
      return;
    }
    const bins = cesdk.controlOf('Bins');
    if (bins && payload?.key === 'media' && cesdk.ui.hasFeature('bins') && !cesdk.ui.model.phone) {
      builder.View('project', { component: bins, props: {} });
      return;
    }
    // Without a shelf of its own, sound sits with the rest of the media.
    const given = (payload?.entries as string[]) ?? cesdk.ui.findAllAssetLibraryEntries();
    const entries =
      payload?.key === 'media' && !cesdk.ui.hasFeature('audio') && !given.includes('ly.img.audio')
        ? [...given, 'ly.img.audio']
        : given;
    builder.Library('library', { entries, searchable: !entries.includes('ly.img.transition') });
  });
  ui.registerComponent('ly.img.assetLibrary.dock', ({ builder, payload, cesdk }) => {
    const {
      key = 'library',
      icon,
      label,
      entries,
    } = payload as { key?: string; icon?: string; label?: string; entries?: string[] };
    const panel = 'ly.img.panel.assetLibrary';
    const open = cesdk.ui.isPanelOpen(panel, { payload: { key } });
    builder.Button(key, {
      icon: icon ?? 'media',
      label,
      isActive: open,
      variant: 'plain',
      onClick: () =>
        open
          ? cesdk.ui.closePanel(panel)
          : cesdk.ui.openPanel(panel, { position: 'left', payload: { key, entries, title: label } }),
    });
  });
}
