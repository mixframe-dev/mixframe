import Mixframe, { type Configuration } from '../src/index';
import { FILM } from './sprite-fright';
import { SAMPLE } from './sample';
import { THEMES } from './themes';

/** Opens the demo: a launch screen, places to save, and speech on computers that can run it. */
export async function start(overrides: Configuration = {}): Promise<Mixframe> {
  const editor = await Mixframe.create('#editor', {
    theme: THEMES[0]!.theme,
    ui: { themes: THEMES, preset: 'default', features: { presetSwitch: true } },
    // Models that were downloaded before are warmed up. Nobody gets a large download they didn't ask for.
    speech: { browser: { preload: 'downloaded' } },
    transcription: { browser: { preload: 'downloaded' }, background: 'downloaded' },
    connections: true,
    places: { browser: true, folder: true },
    launch: {
      title: 'Video editor',
      starters: [...FILM, SAMPLE],
    },
    ...overrides,
  });
  await editor.addDefaultAssetSources();
  if (!editor.home.active) {
    await editor.createVideoScene();
  }
  // For trying the API in the console.
  Object.assign(window, { editor });
  return editor;
}
