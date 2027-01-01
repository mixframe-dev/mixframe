import type { Mixframe } from '../../editor/sdk';

export function librarySearch(sdk: Mixframe): void {
  const { engine } = sdk;

  if (sdk.config.search) {
    const { search } = sdk.config;
    engine.asset.addSource({
      id: 'nle.search',
      findAssets: async ({ query, page, perPage }) => {
        const r = await search({ text: query ?? '', page, perPage });
        return {
          assets: r.items.map(({ id, label, ...m }) => ({
            id,
            label,
            meta: {
              ...m,
              kind: m.mimeType?.split('/')[0],
              ...(m.duration ? { duration: String(m.duration) } : {}),
            } as never,
          })),
          total: r.total,
          currentPage: page,
          ...(r.nextPage !== undefined ? { nextPage: r.nextPage } : {}),
        };
      },
    });
  }
}
