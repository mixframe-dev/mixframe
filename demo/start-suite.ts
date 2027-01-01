import { ALL_APPS, Suite, type SuiteConfiguration } from '../src/suite.entry';
import { FILM } from './sprite-fright';
import { SAMPLE } from './sample';
import { IMAGE_THEMES, imageStarter } from './start-image';
import { THEMES } from './themes';

/** Opens every editor there is, with a page in front to choose from. */
export async function startSuite(overrides: Partial<SuiteConfiguration> = {}): Promise<Suite> {
  const suite = await Suite.create('#editor', {
    use: ALL_APPS,
    theme: THEMES[0]!.theme,
    connections: true,
    places: { browser: true, folder: true },
    ui: { preset: 'default', features: { presetSwitch: true } },
    apps: {
      video: {
        ui: { themes: THEMES },
        speech: { browser: { preload: 'downloaded' } },
        transcription: { browser: { preload: 'downloaded' }, background: 'downloaded' },
        launch: {
          starters: [...FILM, SAMPLE],
        },
      },
      image: {
        ui: { themes: IMAGE_THEMES },
        cutout: { browser: true },
        launch: { starters: [imageStarter('sprite-fright.jpg')] },
      },
    },
    ...overrides,
  });
  Object.assign(window, { suite });
  return suite;
}
