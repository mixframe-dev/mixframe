import type { EditorFeature } from '../../editor/feature';
import { importTimeline } from './interchange';
import { TIMELINE_FILES } from '../../scene/interchange';
import { interchangePanels } from './panels';

/** Timelines from and for other editors. */
export const interchangeFeature: EditorFeature = {
  id: 'interchange',
  opens: [
    {
      accepts: (_file, ext) => TIMELINE_FILES.includes(`.${ext}`),
      open: async (sdk, file, all) => {
        await importTimeline(
          sdk,
          file,
          all.filter((x) => x !== file),
        );
        return 'all';
      },
    },
  ],
  setup(sdk) {
    interchangePanels(sdk);
  },
};
