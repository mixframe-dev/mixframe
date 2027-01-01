/**
 * The page the browser tests drive. It isn't part of the demo or the package.
 *
 * `?home` opens the demo itself. Everything else opens an editor straight away, with placeholder models:
 * - `empty`, `sample=launch`, `sample=reel`: what is in the project
 * - `bare`: no models, `people`: people connect their own
 * - `ui`, `side`, `media`, `theme`, `plugin`: how the editor is set up
 */
import Mixframe, * as sdk from '../../../src/index';
import { LIBRARY } from '../../../src/scene/effects/library';
import * as testing from '../../../src/testing';
import { spriteFright } from '../../../demo/sprite-fright';
import { start } from '../../../demo/start';
import { THEMES } from '../../../demo/themes';
import { storyboard } from './storyboard';
import { titleSequence } from './title-sequence';

const params = new URLSearchParams(location.search);

function placeholderModels(): sdk.ProviderMap {
  const all = testing.mockProviders();
  return { ...all, 'text-to-video': [all['text-to-video'] as sdk.Provider, storyboard] };
}

function themeFrom(value: string | null): sdk.Theme {
  if (value?.startsWith('{')) {
    return JSON.parse(value) as sdk.Theme;
  }
  return (THEMES.find(({ id }) => id === value) ?? THEMES[0]!).theme;
}

async function open(): Promise<Mixframe> {
  const editor = await Mixframe.create('#editor', {
    theme: themeFrom(params.get('theme')),
    ui: {
      themes: THEMES,
      preset: (params.get('ui') ?? 'default') as sdk.Preset,
      features: { presetSwitch: true },
      side: params.get('side') as sdk.Side | null,
    },
    providers: params.has('bare') ? {} : placeholderModels(),
    ...(params.has('people') ? { connections: true } : {}),
  });
  if (params.get('media') === 'library') {
    editor.ui.setGlobalStateValue('nle.bins.tab', 'library');
  }
  await editor.addDefaultAssetSources();
  await editor.createVideoScene();
  if (params.has('sample')) {
    await (params.get('sample') === 'launch' ? titleSequence : spriteFright)(editor);
  }
  if (params.has('plugin')) {
    await editor.addPlugin((await import('../../../examples/plugin')).default);
  }
  return editor;
}

/** `?home&s3` also keeps projects in a bucket. */
const places = params.has('s3')
  ? { places: { browser: true, folder: true, s3: { sign: params.get('s3') || '/api/s3' } } }
  : {};
const editor = params.has('home') ? await start(places) : await open();
Object.assign(window, {
  editor,
  sdk,
  testing: {
    ...testing,
    library: LIBRARY,
    element: () => import('../../../src/element'),
    vue: () => Promise.all([import('vue'), import('../../../src/vue')]),
  },
});
