import type { EditorTool } from '../../editor/feature';

export const textTools: EditorTool[] = [
  {
    id: 'type',
    order: 120,
    needs: 'text',
    label: 'Type',
    icon: 'type',
    about: 'Click in the picture and write',
  },
];
