import type { EditorFeature } from '../../editor/feature';
import { historyFeature } from '../../features/history';
import { projectsFeature } from '../../features/projects';
import { exportFeature } from '../../features/export';
import { libraryFeature } from '../../features/library';
import { mediaFeature } from '../../features/media';
import { sequencesFeature } from '../../features/sequences';
import { playbackFeature } from '../../features/playback';
import { markersFeature } from '../../features/markers';
import { selectionFeature } from '../../features/selection';
import { viewerFeature } from '../../features/viewer';
import { sourceMonitorFeature } from '../../features/source-monitor';
import { timelineFeature } from '../../features/timeline';
import { transitionsFeature } from '../../features/transitions';
import { layoutFeature } from '../../features/layout';
import { textFeature } from '../../features/text';
import { captionsFeature } from '../../features/captions';
import { shapesFeature } from '../../features/shapes';
import { transformFeature } from '../../features/transform';
import { animationFeature } from '../../features/animation';
import { colorFeature } from '../../features/color';
import { effectsFeature } from '../../features/effects';
import { shadersFeature } from '../../features/shaders';
import { masksFeature } from '../../features/masks';
import { mixerFeature } from '../../features/mixer';
import { templatesFeature } from '../../features/templates';
import { generateFeature } from '../../features/generate';
import { dialogueFeature } from '../../features/dialogue';
import { assistantFeature } from '../../features/assistant';
import { interchangeFeature } from '../../features/interchange';
import { customizeFeature } from '../../features/customize';
import { shortcutsFeature } from '../../features/shortcuts';

export const videoFeatures: EditorFeature[] = [
  historyFeature,
  projectsFeature,
  exportFeature,
  libraryFeature,
  mediaFeature,
  sequencesFeature,
  playbackFeature,
  markersFeature,
  selectionFeature,
  viewerFeature,
  sourceMonitorFeature,
  timelineFeature,
  transitionsFeature,
  layoutFeature,
  textFeature,
  captionsFeature,
  shapesFeature,
  transformFeature,
  animationFeature,
  colorFeature,
  effectsFeature,
  shadersFeature,
  masksFeature,
  mixerFeature,
  templatesFeature,
  generateFeature,
  dialogueFeature,
  assistantFeature,
  interchangeFeature,
  customizeFeature,
  shortcutsFeature,
];
