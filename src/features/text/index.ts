import type { EditorFeature } from '../../editor/feature';
import { textTools } from './tools';
import { stockText, textCard } from './library';
import styles from './styles.css?inline';
import { textInspector } from './inspector';

/** Text and its letters. */
export const textFeature: EditorFeature = {
  id: 'text',
  styles,
  tools: textTools,
  cards: { text: textCard },
  stock: stockText,
  setup(sdk) {
    textInspector(sdk);
    sdk.ui.addAssetLibraryEntry({
      id: 'ly.img.text',
      sourceIds: ['ly.img.text'],
      title: 'Text',
      icon: 'text',
      gridColumns: 2,
    });
  },
};
