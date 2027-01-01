import type { EditorFeature } from '../../editor/feature';
import { addShaderShelves, editShader, pickShaderImage } from './shaders';
import { shadersControls } from './controls';
import styles from './styles.css?inline';

/** Shaders of your own. */
export const shadersFeature: EditorFeature = {
  id: 'shaders',
  styles,
  stock: (sdk) => void addShaderShelves(sdk),
  setup(sdk) {
    shadersControls(sdk);
    sdk.actions.register('shader.edit', (id: string) => editShader(sdk, id));
    sdk.actions.register('shader.pickImage', (block: number, property: string) =>
      pickShaderImage(sdk, block, property),
    );
  },
};
