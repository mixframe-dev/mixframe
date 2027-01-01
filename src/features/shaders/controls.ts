import type { Mixframe } from '../../editor/sdk';
import ShaderCode from './ShaderCode.vue';

export function shadersControls(sdk: Mixframe): void {
  const { ui } = sdk;

  ui.registerPanel('nle.panel.shader', ({ builder: b }) => b.View('shader', { component: ShaderCode }));
}
