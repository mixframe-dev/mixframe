/** The image editor. `?home` starts on its first screen, `?ui=` picks the mode, `?models` has placeholder models. */
import { startImage } from '../../../../demo/start-image';
import type { Preset } from '../../../../src/editor/state/presets';
import { browserCutout } from '../../../../src/image.entry';
import { mockProviders } from '../../../../src/testing';

const params = new URLSearchParams(location.search);
Object.assign(window, { browserCutout });
await startImage(
  {
    cutout: {},
    ...(params.has('home') ? {} : { launch: false }),
    ui: {
      preset: (params.get('ui') ?? 'default') as Preset,
      features: { presetSwitch: true },
      remember: false,
    },
    ...(params.has('models') ? { providers: mockProviders() } : { connections: false }),
  },
  '../sprite-fright.jpg',
);
