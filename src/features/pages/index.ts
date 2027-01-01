import { EngineError } from '../../core/errors';
import type { EditorFeature } from '../../editor/feature';
import type { Mixframe } from '../../editor/sdk';
import { adapt } from '../../scene/still/adapt';
import { SIZES } from '../photo/sizes';
import PagesBar from './PagesBar.vue';
import SizesWindow from './SizesWindow.vue';
import styles from './styles.css?inline';

const ALL = SIZES.flatMap(([, list]) => list);

/** Several pages in one document, and one design in every size. */
export const pagesFeature: EditorFeature = {
  id: 'pages',
  styles,
  regions: {
    windows: {
      component: SizesWindow,
      motion: 'window',
      props: ({ ui }) => (ui.getGlobalStateValue('pages.sizes', false) ? {} : null),
    },
    'under-stage': {
      component: PagesBar,
      props: (sdk) => {
        sdk.watchDocument();
        const { scene } = sdk.engine;
        const some = scene.get() !== null && (sdk.ui.hasFeature('pages') || scene.getPages().length > 1);
        return some && !sdk.ui.model.phone ? {} : null;
      },
    },
  },
  setup(sdk: Mixframe) {
    const { engine, commands } = sdk;
    const { block: B, scene } = engine;
    const need = (page?: number): number => {
      const id = page ?? scene.getCurrentPage();
      if (id === null || !scene.getPages().includes(id)) {
        throw new EngineError('There is no such page');
      }
      return id;
    };
    const go = async (page: number): Promise<void> => {
      engine.store.select([]);
      scene.setCurrentPages([page]);
      await sdk.actions.run('zoom.toFit');
    };
    const page = { type: 'integer', description: 'Default: the open page' } as const;
    commands.register([
      {
        id: 'page.list',
        title: 'List the pages',
        category: 'page',
        readOnly: true,
        hidden: true,
        run: () =>
          scene.getPages().map((id) => ({
            id,
            name: B.getName(id),
            size: [B.getWidth(id), B.getHeight(id)],
            open: id === scene.getCurrentPage(),
          })),
      },
      {
        id: 'page.open',
        title: 'Go to a page',
        category: 'page',
        hidden: true,
        params: { page },
        required: ['page'],
        run: ({ page }: { page: number }) => go(need(page)),
      },
      {
        id: 'page.add',
        title: 'Add a page',
        category: 'page',
        description: 'An empty one after the open page, in the same size. Opens it and returns its id.',
        run: async () => {
          const from = need();
          const made = B.create('page', true);
          B.setSize(made, B.getWidth(from), B.getHeight(from));
          B.setFillSolidColor(made, 1, 1, 1, 1);
          B.insertChild(scene.get()!, made, B.getChildren(scene.get()!).indexOf(from) + 1);
          await go(made);
          return made;
        },
      },
      {
        id: 'page.duplicate',
        title: 'Duplicate a page',
        category: 'page',
        params: { page },
        run: async ({ page }: { page?: number }) => {
          const from = need(page);
          const made = B.duplicate(from);
          B.insertChild(scene.get()!, made, B.getChildren(scene.get()!).indexOf(from) + 1);
          await go(made);
          return made;
        },
      },
      {
        id: 'page.remove',
        title: 'Delete a page',
        category: 'page',
        params: { page },
        run: async ({ page }: { page?: number }) => {
          const all = scene.getPages();
          const gone = need(page);
          if (all.length < 2) {
            throw new EngineError('The last page stays');
          }
          const next = all[all.indexOf(gone) + 1] ?? all[all.indexOf(gone) - 1]!;
          const open = scene.getCurrentPage() === gone ? next : scene.getCurrentPage()!;
          B.destroy(gone);
          await go(open);
        },
      },
      {
        id: 'page.move',
        title: 'Move a page',
        category: 'page',
        hidden: true,
        params: { page, position: { type: 'integer', minimum: 0 } },
        required: ['position'],
        run: ({ page, position }: { page?: number; position: number }) =>
          B.insertChild(scene.get()!, need(page), position),
      },
      {
        id: 'page.sizes',
        title: 'Make other sizes',
        category: 'page',
        description:
          'Copies the open page into each size, with everything on it arranged to fit. The page itself stays as it is. Returns the ids of the new pages.',
        params: { sizes: { type: 'array', items: { type: 'string', enum: ALL.map((s) => s.id) } } },
        required: ['sizes'],
        run: ({ sizes }: { sizes: string[] }) => {
          const from = need();
          let at = B.getChildren(scene.get()!).indexOf(from);
          return sizes.map((id) => {
            const size = ALL.find((s) => s.id === id);
            if (!size) {
              throw new EngineError(`There is no size "${id}"`);
            }
            const made = B.duplicate(from);
            B.insertChild(scene.get()!, made, ++at);
            adapt(engine, made, size.width, size.height);
            B.setName(made, size.label);
            return made;
          });
        },
      },
    ]);
  },
};
