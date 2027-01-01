import { actionKit } from '../../editor/kits/action-kit';
import { sequenceWindow } from './frame-formats';
import type { Mixframe } from '../../editor/sdk';

export function sequencesActions(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const { a } = actionKit(sdk);

  sdk.ui.toMain = () => {
    const main = engine.scene.getPages()[0];
    if (main !== undefined && engine.scene.getCurrentPage() !== main) {
      E.sequences.open(main);
    }
  };
  a('project.setup', () => sequenceWindow(sdk, 'project'));
  a('project.settings', () => sequenceWindow(sdk, 'edit'));
  a('page.resize', (width: number, height: number) => E.resizeFrame(width, height));
}
