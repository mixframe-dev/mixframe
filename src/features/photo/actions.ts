import type { DropPoint } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import type { AssetDefinition } from '../../scene/api/asset';
import { basePicture } from '../../scene/still/commands';

const PICTURES = 'image/png,image/jpeg,image/webp,image/avif,image/gif,image/svg+xml,.psd,.psb';
const titleOf = (file: File): string => file.name.replace(/\.\w+$/, '');

export function photoActions(sdk: Mixframe): void {
  const { engine, actions } = sdk;
  const { block, scene } = engine;
  const keep = async (file: File): Promise<string> =>
    (await actions.run<AssetDefinition>('uploadFile', file, () => {}, {})).meta!.uri!;

  /** Makes a picture the whole document: the page gets its size. */
  const fill = async (source: string | File): Promise<void> => {
    await scene.createDesignFromImage(typeof source === 'string' ? source : await keep(source));
    const base = basePicture({ engine }, scene.getCurrentPage()!)!;
    // The adjustments are there from the start, and it can't be pushed out of its frame by accident.
    sdk.edits.color(base);
    block.setTransformLocked(base, true);
    if (typeof source !== 'string') {
      block.setName(scene.get()!, titleOf(source));
      block.setName(base, titleOf(source));
    }
    engine.store.clearHistory();
    engine.store.select([]);
    await actions.run('zoom.toFit');
    sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus({ preventScroll: true });
  };
  actions.register('image.fill', fill);
  actions.register('image.open', async (source?: string | File) => {
    const from = source ?? (await sdk.utils.pickFiles(PICTURES, false))[0];
    if (!from) {
      return;
    }
    const { home } = sdk;
    // An app that names the picture has decided. A person who picks one may have work open that is kept nowhere.
    if (source === undefined && !home.active && !(await home.settle())) {
      return;
    }
    if (typeof from !== 'string' && /\.ps[db]$/i.test(from.name)) {
      await actions.run('psd.open', from);
      return;
    }
    if (home.active) {
      const name = typeof from === 'string' ? '' : titleOf(from);
      await home.begin({
        id: 'picture',
        name: name || home.fresh(home.here),
        open: () => fill(from),
      });
    } else {
      await fill(from);
    }
  });
  actions.register('image.add', async (file: File, at?: DropPoint) => {
    const id = await block.addImage(await keep(file), { parent: scene.getCurrentPage()! });
    if (at) {
      block.setPosition(id, at.x - block.getFrameWidth(id) / 2, at.y - block.getFrameHeight(id) / 2);
    }
    block.setName(id, titleOf(file));
    engine.store.select([id]);
    engine.editor.addUndoStep();
  });
  actions.register('project.setup', () => sdk.ui.setGlobalStateValue('image.window', 'new'));
  actions.register('project.settings', () => sdk.ui.setGlobalStateValue('image.window', 'size'));
}
