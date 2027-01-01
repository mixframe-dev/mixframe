import type { DropPoint, EditorFeature } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import { readPsdInto } from './read';
import { writePsdOf } from './write';

const tell = ({ ui, i18n }: Mixframe, start: string, lost: string[]): void => {
  if (lost.length) {
    ui.showNotification({ type: 'warning', message: `${i18n.translate(start)}: ${lost.join(', ')}` });
  }
};
export const isPsd = (file: File): boolean => /\.ps[db]$/i.test(file.name);

/** Photoshop files, opened and saved with their layers. */
export const psdFeature: EditorFeature = {
  id: 'psd',
  opens: [
    {
      accepts: isPsd,
      open: (sdk, file, _all, at) =>
        sdk.home.worked ? sdk.actions.run('psd.add', file, at) : sdk.actions.run('psd.open', file),
    },
  ],
  setup(sdk) {
    const { actions, engine, home } = sdk;
    actions.register('psd.open', async (file: File) => {
      const name = file.name.replace(/\.\w+$/, '');
      const open = async (): Promise<void> => {
        const lost = await readPsdInto(sdk, file, name);
        engine.store.clearHistory();
        engine.store.select([]);
        await actions.run('zoom.toFit');
        tell(sdk, 'Not brought along', lost);
      };
      await (home.active ? home.begin({ id: 'psd', name, open }) : open());
    });
    // Into the open page, as one group with all its layers.
    actions.register('psd.add', async (file: File, at?: DropPoint) => {
      const { block, editor, scene, store } = engine;
      const page = scene.getCurrentPage()!;
      const aside = block.create('page');
      block.appendChild(block.getParent(page)!, aside);
      try {
        const lost = await readPsdInto(sdk, file, file.name.replace(/\.\w+$/, ''), aside);
        const [w, h] = [block.getWidth(aside), block.getHeight(aside)];
        const group = block.create('group', true);
        block.setName(group, file.name.replace(/\.\w+$/, ''));
        block.setSize(group, w, h);
        block.appendChild(page, group);
        for (const layer of block.getChildren(aside)) {
          block.appendChild(group, layer);
        }
        const [W, H] = [block.getWidth(page), block.getHeight(page)];
        const fit = Math.min(1, W / w, H / h);
        block.scale(group, fit);
        const { x, y } = at ?? { x: W / 2, y: H / 2 };
        block.setPosition(group, x - (w * fit) / 2, y - (h * fit) / 2);
        store.select([group]);
        tell(sdk, 'Not brought along', lost);
      } finally {
        block.destroy(aside);
      }
      editor.addUndoStep();
    });
    actions.register('psd.export', async () => {
      const { blob, lost } = await writePsdOf(sdk);
      await sdk.utils.downloadFile(
        blob,
        blob.type as never,
        sdk.utils.fileOf('image/png').replace(/\.\w+$/, '.psd'),
      );
      tell(sdk, 'Left out of the file', lost);
    });
    sdk.commands.register({
      id: 'image.psd',
      title: 'Save as a Photoshop file',
      category: 'image',
      description: 'Saves the open page as a .psd with its layers, groups, masks, texts and adjustments.',
      enabled: () => engine.scene.getCurrentPage() !== null || 'There is no picture yet',
      run: () => actions.run('psd.export'),
    });
  },
};
