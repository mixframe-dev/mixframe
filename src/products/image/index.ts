import type { EditorProduct } from '../../editor/product';
import { Mixframe } from '../../editor/sdk';
import { arrangeImageEditor } from './arrangement';
import { imageFeatures } from './features';
import { IMAGE_KEYS } from './keys';

export const imageProduct: EditorProduct = {
  id: 'image',
  features: imageFeatures,
  arrange: arrangeImageEditor,
  blank: (sdk, size) => sdk.createDesignScene(size),
  media: ['image'],
  purposes: ['chat', 'image', 'imageEdit'],
  keys: IMAGE_KEYS,
  modes: {
    minimal: 'Tap something, change it, export',
    default: 'Text, shapes and photos on layers',
    advanced: 'Tools, masks, adjustment layers, every setting',
  },
  switches: {
    undo: 0,
    title: 0,
    export: 0,
    media: 0,
    text: 0,
    shapes: 0,
    transform: 0,
    duplicate: 0,
    delete: 0,
    replace: 0,
    inspector: 2,
    color: 0,
    crop: 0,
    cutout: 0,
    designs: 0,
    pages: 1,
    brand: 1,
    zoom: 0,
    layerOrder: 1,
    effects: 0,
    project: 0,
    layers: 1,
    viewTools: 1,
    overlays: 1,
    masks: 2,
    painting: 2,
    adjustmentLayers: 2,
    styling: 1,
    blending: 2,
    grouping: 1,
    curvedText: 1,
    frameSize: 1,
    preview: 1,
    generate: 1,
    assistant: 1,
    commandPalette: 1,
    shortcutEditor: 1,
    perspective: 2,
    pathTools: 2,
    mattes: 2,
    shaders: 2,
    theme: 2,
    featureChooser: 2,
    presetSwitch: 3,
    extraEffects: 3,
  },
  phrase: (text) =>
    text
      .replace('Pick, move and trim clips', 'Pick and move layers')
      .replace('the timeline or the picture', 'the picture')
      .replace(/\bWatch full screen\b/, 'Only the picture')
      .replace(/\bTimeline\b/, 'Arrange')
      .replace(/\bclip\b/g, 'layer')
      .replace(/\bclips\b/g, 'layers')
      .replace(/\bClip\b/g, 'Layer')
      .replace(/\bClips\b/g, 'Layers')
      .replace(/ to the timeline\b/, ''),
};

/** The image editor: one picture, without a timeline. */
export class ImageEditor extends Mixframe {
  static override readonly product = imageProduct;

  /** Open a picture by its address or from a file. Its size becomes the size of the page. */
  async openImage(source: string | File): Promise<void> {
    await this.actions.run('image.open', source);
  }
}
