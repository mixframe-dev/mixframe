import type { EditorFeature } from '../../editor/feature';
import { Dialogue } from './dialogue';
import DialogueWindow from './DialogueWindow.vue';
import VoicesWindow from './VoicesWindow.vue';
import { dialoguePanels } from './panels';
import styles from './styles.css?inline';

declare module '../../editor/feature' {
  interface FeatureServices {
    dialogue: Dialogue;
  }
}

/** New lines, changed words and voices. */
export const dialogueFeature: EditorFeature = {
  id: 'dialogue',
  styles,
  services: { dialogue: (sdk) => new Dialogue(sdk) },
  regions: {
    windows: [
      {
        component: DialogueWindow,
        motion: 'window',
        props: ({ dialogue }) => (dialogue.state.open ? {} : null),
      },
      {
        component: VoicesWindow,
        motion: 'window',
        props: ({ dialogue }) => (dialogue.state.voices ? {} : null),
      },
    ],
  },
  needs: { dialogue: { met: ({ dialogue }) => dialogue.speakers.length > 0 || dialogue.editors.length > 0 } },
  lacks: ({ dialogue }, command) =>
    (command === 'dialogue.edit' && !dialogue.editors.length) ||
    (/^(dialogue\.say|voice\.)/.test(command) && !dialogue.speakers.length),
  setup(sdk) {
    dialoguePanels(sdk);
    sdk.actions.register(
      'voice.choose',
      (o: { provider: string; value?: string; pick: (id: string) => void }) => {
        sdk.dialogue.state.voices = { type: 'text-to-speech', ...o };
      },
    );
  },
};
