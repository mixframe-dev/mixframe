import type { EditorTool } from '../../editor/feature';

export const viewerTools: EditorTool[] = [
  { id: 'select', order: 10, label: 'Selection', icon: 'cursor', about: 'Pick, move and trim clips' },
  {
    id: 'hand',
    order: 100,
    needs: 'viewTools',
    label: 'Hand',
    icon: 'hand',
    about: 'Drag the timeline or the picture around',
  },
  {
    id: 'zoom',
    order: 110,
    needs: 'viewTools',
    label: 'Zoom',
    icon: 'zoom',
    about: 'Click to zoom in there. Hold Alt to zoom out',
  },
];
