import type { Mixframe } from '../../editor/sdk';

/** Where everything is when the video editor opens. */
export function arrangeVideoEditor(sdk: Mixframe): void {
  const { ui } = sdk;
  const dock = (key: string, label: string, icon: string, entry: string) => ({
    id: 'ly.img.assetLibrary.dock',
    key,
    label,
    icon,
    entries: [entry],
  });
  ui.setNavigationBarOrder([
    'ly.img.undoRedo.navigationBar',
    'ly.img.title.navigationBar',
    'nle.status.navigationBar',
    'ly.img.spacer',
    'nle.people.navigationBar',
    'ly.img.project.navigationBar',
    'nle.preset.navigationBar',
    'nle.assistant.navigationBar',
    'nle.inspector.navigationBar',
    'ly.img.exportVideo.navigationBar',
  ]);
  ui.setDockOrder([
    { id: 'nle.template.dock' },
    dock('media', 'Media', 'media', 'ly.img.media'),
    dock('text', 'Text', 'text', 'ly.img.text'),
    { id: 'nle.captions.dock' },
    dock('templates', 'Templates', 'template', 'ly.img.template'),
    dock('shapes', 'Shapes', 'shapes', 'ly.img.vector.shape'),
    dock('audio', 'Audio', 'audio', 'ly.img.audio'),
    { id: 'nle.dock.looks' },
    dock('effects', 'Effects', 'effects', 'ly.img.effect'),
    dock('transitions', 'Transitions', 'transition', 'ly.img.transition'),
    dock('animate', 'Animate', 'animate', 'ly.img.animation'),
    { id: 'nle.generate.dock' },
  ]);
  ui.setCanvasMenuOrder([
    'nle.edit.canvasMenu',
    ...['group', 'replace', 'bringForward', 'sendBackward', 'duplicate', 'delete'].map(
      (n) => `ly.img.${n}.canvasMenu`,
    ),
  ]);
  ui.setCanvasBarOrder(['ly.img.zoom.canvasBar'], 'top');
  ui.setComponentOrder({ in: 'ly.img.video.timeline.controls.bar' }, [
    'ly.img.video.timeline.playbackInfo',
    'nle.timeline.more',
    'nle.timeline.tool',
    'ly.img.video.timeline.split',
    'nle.timeline.adjustment',
    'nle.timeline.scopes',
    'nle.timeline.mixer',
    'ly.img.video.voiceover',
    'ly.img.video.timeline.duplicate',
    'ly.img.video.timeline.delete',
    'ly.img.separator',
    'ly.img.video.timeline.keyframes',
    'ly.img.video.timeline.snap',
    'ly.img.spacer',
    'ly.img.video.timeline.playPause',
    'ly.img.spacer',
    'ly.img.video.timeline.loop',
    'ly.img.separator',
    'ly.img.video.timeline.zoom',
  ]);
  ui.setInspectorBarOrder(
    [
      'generated',
      'component',
      'fields',
      'caption',
      'text',
      'curve',
      'spoken',
      'lottie',
      'media',
      'ducking',
      'sound',
      'layer',
      'color',
      'masks',
      'transform',
      'fill',
      'shape',
      'points',
      'stroke',
      'shadow',
      'crop',
      'animation',
      'letters',
      'perspective',
      'motionBlur',
      'effects',
      'modifiers',
      'matte',
      'transition',
      'template',
    ].map((n) => `ly.img.inspector.${n}`),
  );
  ui.openPanel('ly.img.panel.assetLibrary', {
    position: 'left',
    payload: { key: 'media', entries: ['ly.img.media'], title: 'Media' },
  });
}
