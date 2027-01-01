import type { Configuration, Starter } from '../src/image.entry';
import ImageEditor from '../src/image.entry';
import { LOOKS } from '../src/editor/theme/theme';
import { THEMES } from './themes';

/** What suits a picture: the plain looks, a medium gray to judge color against, and a brand's own. */
export const IMAGE_THEMES = [
  ...THEMES.filter(({ id }) => ['dark', 'light'].includes(id)),
  {
    id: 'gray',
    label: 'Neutral gray',
    theme: {
      ...LOOKS.premiere,
      dark: {
        background: '#3a3a3a',
        surface: '#4a4a4a',
        raised: '#5c5c5c',
        hover: '#6a6a6a',
        text: '#f2f2f2',
        muted: '#c4c4c4',
        faint: '#a2a2a2',
      },
    },
  },
  ...THEMES.filter(({ id }) => id === 'brand'),
];

export const imageStarter = (picture: string): Starter => ({
  id: 'sprite-fright',
  name: 'Sprite Fright',
  about: 'A frame from the Blender film',
  thumbUri: picture,
  open: (sdk) => sdk.actions.run('image.fill', picture),
});

/** Opens the image editor the way the demo shows it. */
export async function startImage(
  overrides: Configuration = {},
  picture = 'sprite-fright.jpg',
): Promise<ImageEditor> {
  const editor = await ImageEditor.create('#editor', {
    theme: IMAGE_THEMES[0]!.theme,
    ui: { themes: IMAGE_THEMES, preset: 'default', features: { presetSwitch: true } },
    connections: true,
    cutout: { browser: true },
    places: { browser: true, folder: true },
    launch: {
      title: 'Image editor',
      starters: [imageStarter(picture)],
    },
    ...overrides,
  });
  await editor.addDefaultAssetSources();
  if (!editor.home.active) {
    await editor.createDesignScene();
  }
  Object.assign(window, { editor });
  return editor;
}
