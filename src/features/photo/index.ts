import ToolStrip from '../../editor/components/ToolStrip.vue';
import type { EditorFeature } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import { selectionBar } from './bar';
import { photoActions } from './actions';
import { photoControls } from './controls';
import CropTool from './CropTool.vue';
import NewPicture from './NewPicture.vue';
import { photoShortcuts } from './shortcuts';
import SelectionBar from './SelectionBar.vue';
import StageBar from './StageBar.vue';
import styles from './styles.css?inline';

const tools = ({ ui }: Mixframe): Record<string, unknown> | null =>
  ui.level === 2 && !ui.model.phone && ui.hasFeature('viewTools') ? {} : null;

/** Opening or starting a picture, its size, and cropping it. */
export const photoFeature: EditorFeature = {
  id: 'photo',
  styles,
  regions: {
    'left-column': { component: ToolStrip, props: tools },
    'above-stage': {
      component: SelectionBar,
      props: ({ ui }) => (ui.level === 1 && !ui.model.phone ? {} : null),
    },
    'under-stage': { component: StageBar },
    windows: {
      component: NewPicture,
      motion: 'window',
      props: ({ ui }) => {
        const mode = ui.getGlobalStateValue<'new' | 'size' | null>('image.window', null);
        return mode && { mode };
      },
      key: ({ mode }) => mode as string,
    },
  },
  tools: [
    {
      id: 'crop',
      label: 'Crop',
      icon: 'crop',
      about: 'Choose the part of the picture to keep',
      order: 20,
      needs: 'crop',
      stage: CropTool,
    },
  ],
  opens: [
    {
      // A picture becomes the document only while there is nothing to lose. Otherwise it goes on top.
      accepts: (file) => file.type.startsWith('image/'),
      open: async (sdk, file, _all, at) => {
        await (sdk.home.worked
          ? sdk.actions.run('image.add', file, at)
          : sdk.actions.run('image.fill', file));
      },
    },
  ],
  setup(sdk) {
    photoActions(sdk);
    photoControls(sdk);
    selectionBar(sdk);
    return photoShortcuts(sdk);
  },
};
