import type { Mixframe } from '../../editor/sdk';

/** Where everything is when the image editor opens. */
export function arrangeImageEditor(sdk: Mixframe): void {
  const { ui } = sdk;
  const shelf = (key: string, label: string, icon: string, ...entries: string[]) => ({
    id: 'ly.img.assetLibrary.dock',
    key,
    label,
    icon,
    entries,
  });
  ui.setNavigationBarOrder([
    'ly.img.undoRedo.navigationBar',
    'ly.img.title.navigationBar',
    'nle.status.navigationBar',
    'ly.img.spacer',
    'image.open.navigationBar',
    'ly.img.project.navigationBar',
    'nle.preset.navigationBar',
    'nle.assistant.navigationBar',
    'ly.img.exportImage.navigationBar',
  ]);
  ui.setDockOrder([
    { id: 'image.designs.dock' },
    shelf('shapes', 'Elements', 'shapes', 'image.stickers', 'ly.img.vector.shape', 'image.frames'),
    shelf('text', 'Text', 'text', 'ly.img.text'),
    shelf('media', 'Uploads', 'image', 'ly.img.media'),
    { id: 'image.brand.dock' },
    { id: 'image.effects.dock' },
    { id: 'nle.generate.dock' },
  ]);
  ui.setCanvasMenuOrder([]);
  ui.setInspectorBarOrder(
    [
      'cutout',
      'generated',
      'layer',
      'color',
      'text',
      'curve',
      'transform',
      'fill',
      'shape',
      'points',
      'stroke',
      'shadow',
      'effects',
      'masks',
      'perspective',
      'modifiers',
      'matte',
    ].map((n) => `ly.img.inspector.${n}`),
  );
  ui.setGlobalStateValue('nle.side', 'design');
  ui.setGlobalStateValue('nle.inspector.tab', 'color');
}
