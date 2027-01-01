import type { EditorTool } from '../../editor/feature';
import PixelTool from './PixelTool.vue';

const LIST: [id: string, label: string, about: string][] = [
  ['box', 'Rectangular selection', 'Drag over an area. Shift adds to it, Alt takes away'],
  ['oval', 'Oval selection', 'Drag over an area. Shift adds to it, Alt takes away'],
  ['lasso', 'Lasso', 'Draw around an area. Shift adds to it, Alt takes away'],
  ['wand', 'Magic wand', 'Click a color to select it. Shift adds to it, Alt takes away'],
  ['brush', 'Brush', 'Paint on a layer of its own, or on a mask'],
  ['eraser', 'Eraser', 'Rub something out. Photos keep what is under it'],
  ['heal', 'Heal', 'Paint over a spot to make it go away'],
  ['clone', 'Clone', 'Alt-click where to copy from, then paint'],
  ['dodge', 'Dodge', 'Paint to make lighter'],
  ['burn', 'Burn', 'Paint to make darker'],
];
export const PIXEL_TOOLS = new Set(LIST.map(([id]) => id));
export const paintingTools: EditorTool[] = LIST.map(([id, label, about], i) => ({
  id,
  label,
  about,
  icon: `tool-${id}`,
  order: 30 + i,
  needs: 'painting',
  stage: PixelTool,
}));
