import type { EditorProduct } from '../../editor/product';
import { Mixframe } from '../../editor/sdk';
import { arrangeVideoEditor } from './arrangement';
import { videoFeatures } from './features';

export const videoProduct: EditorProduct = {
  id: 'video',
  features: videoFeatures,
  arrange: arrangeVideoEditor,
  blank: (sdk, size) => sdk.createVideoScene(size),
};

/** The video editor. */
export class VideoEditor extends Mixframe {
  static override readonly product = videoProduct;
}
