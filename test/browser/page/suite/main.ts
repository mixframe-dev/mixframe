import { defineMixframeSuite, Suite, type SuiteConfiguration } from '../../../../src/suite.entry';

defineMixframeSuite();
const use = (new URLSearchParams(location.search).get('use') ?? 'video,image').split(',');
const keep = !new URLSearchParams(location.search).has('loose');
Object.assign(window, { Suite });
const suite = await Suite.create('#editor', {
  use: use as unknown as SuiteConfiguration['use'],
  ...(keep ? { places: { browser: true } } : {}),
  apps: { image: { ui: { preset: 'advanced' } } },
  onOpen: () => {
    Object.assign(window, { opened: ((window as unknown as { opened?: number }).opened ?? 0) + 1 });
  },
}).catch((e: Error) => {
  Object.assign(window, { failed: e.message });
  throw e;
});
Object.assign(window, { suite });
