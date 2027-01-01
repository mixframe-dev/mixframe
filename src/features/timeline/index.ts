import type { EditorFeature } from '../../editor/feature';
import { timelineTools } from './tools';
import CarriedTag from './CarriedTag.vue';
import ClipMenu from './ClipMenu.vue';
import MarkerEditor from './MarkerEditor.vue';
import PasteAttributes from './PasteAttributes.vue';
import QuickWindow from './QuickWindow.vue';
import TimelineRow from './TimelineRow.vue';
import { timelineActions } from './actions';
import { timelineControls } from './controls';
import { timelineShortcuts } from './shortcuts';
import styles from './styles.css?inline';

/** The timeline and its controls. */
export const timelineFeature: EditorFeature = {
  id: 'timeline',
  styles,
  tools: timelineTools,
  regions: {
    timeline: { component: TimelineRow },
    windows: [
      {
        component: ClipMenu,
        motion: 'menu',
        props: ({ ui }) => {
          const menu = ui.getGlobalStateValue<{ x: number; y: number } | null>('nle.menu', null);
          return menu && { ...menu, onClose: () => ui.setGlobalStateValue('nle.menu', null) };
        },
        key: ({ x, y }) => `${x as number},${y as number}`,
      },
      {
        component: MarkerEditor,
        motion: 'window',
        props: (sdk) => {
          sdk.watchDocument();
          const at = sdk.ui.getGlobalStateValue<{ index: number; uri: string | null } | null>(
            'nle.marker',
            null,
          );
          return at && sdk.edits.markers.list(at.uri)[at.index] ? at : null;
        },
        key: ({ uri, index }) => `${uri as string}${index as number}`,
      },
      {
        component: CarriedTag,
        props: ({ ui }) => {
          const carried = ui.getGlobalStateValue('nle.carry', null);
          return carried && { carried };
        },
      },
      {
        component: QuickWindow,
        motion: 'window',
        props: ({ ui }) => {
          const what = ui.getGlobalStateValue<string | null>('nle.quick', null);
          return what ? { what } : null;
        },
        key: ({ what }) => what as string,
      },
      {
        component: PasteAttributes,
        motion: 'window',
        props: ({ ui }) => (ui.getGlobalStateValue('nle.attributes', false) ? {} : null),
      },
    ],
  },
  setup(sdk) {
    timelineActions(sdk);
    timelineControls(sdk);
    timelineShortcuts(sdk);
  },
};
