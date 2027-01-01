import type { EditorFeature } from '../../editor/feature';
import { assistantFeature } from '../../features/assistant';
import { brandFeature } from '../../features/brand';
import { colorFeature } from '../../features/color';
import { cutoutFeature } from '../../features/cutout';
import { customizeFeature } from '../../features/customize';
import { designsFeature } from '../../features/designs';
import { effectsFeature } from '../../features/effects';
import { exportFeature } from '../../features/export';
import { generateFeature } from '../../features/generate';
import { historyFeature } from '../../features/history';
import { layersFeature } from '../../features/layers';
import { layoutFeature } from '../../features/layout';
import { libraryFeature } from '../../features/library';
import { masksFeature } from '../../features/masks';
import { paintingFeature } from '../../features/painting';
import { pagesFeature } from '../../features/pages';
import { photoFeature } from '../../features/photo';
import { projectsFeature } from '../../features/projects';
import { selectionFeature } from '../../features/selection';
import { psdFeature } from '../../features/psd';
import { shadersFeature } from '../../features/shaders';
import { shapesFeature } from '../../features/shapes';
import { shortcutsFeature } from '../../features/shortcuts';
import { textFeature } from '../../features/text';
import { transformFeature } from '../../features/transform';
import { viewerFeature } from '../../features/viewer';

export const imageFeatures: EditorFeature[] = [
  historyFeature,
  projectsFeature,
  exportFeature,
  designsFeature,
  pagesFeature,
  brandFeature,
  psdFeature,
  photoFeature,
  libraryFeature,
  selectionFeature,
  viewerFeature,
  layoutFeature,
  layersFeature,
  textFeature,
  shapesFeature,
  transformFeature,
  colorFeature,
  effectsFeature,
  shadersFeature,
  masksFeature,
  paintingFeature,
  cutoutFeature,
  generateFeature,
  assistantFeature,
  customizeFeature,
  shortcutsFeature,
];
