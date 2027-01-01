import type { EditorFeature } from '../../editor/feature';
import CommandPalette from './CommandPalette.vue';
import ShortcutsWindow from './ShortcutsWindow.vue';
import { shortcutsActions } from './actions';
import { shortcutsShortcuts } from './shortcuts';
import styles from './styles.css?inline';

/** The window for keyboard shortcuts and the command palette. */
export const shortcutsFeature: EditorFeature = {
  id: 'shortcuts',
  styles,
  regions: {
    windows: [
      {
        component: ShortcutsWindow,
        motion: 'window',
        props: ({ ui }) => (ui.getGlobalStateValue('nle.keys', false) ? {} : null),
      },
      {
        component: CommandPalette,
        props: ({ ui }) => (ui.getGlobalStateValue('nle.palette', false) ? {} : null),
      },
    ],
  },
  setup(sdk) {
    shortcutsActions(sdk);
    shortcutsShortcuts(sdk);
  },
};
