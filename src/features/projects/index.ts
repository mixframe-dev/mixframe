import type { EditorFeature } from '../../editor/feature';
import { isLottie } from '../../media/lottie';
import { Home } from './home';
import LaunchScreen from './LaunchScreen.vue';
import { projectsActions } from './actions';
import { projectsControls } from './controls';
import { projectsShortcuts } from './shortcuts';
import { projectsPanels } from './panels';
import styles from './styles.css?inline';

declare module '../../editor/feature' {
  interface FeatureServices {
    home: Home;
  }
}

/** Opening, saving and naming projects, and the project menu. */
export const projectsFeature: EditorFeature = {
  id: 'projects',
  styles,
  services: { home: (sdk) => new Home(sdk) },
  regions: {
    cover: {
      component: LaunchScreen,
      motion: 'curtain',
      props: ({ home }) => (home.state.open || (home.active && !home.state.ready) ? {} : null),
    },
  },
  opens: [
    {
      accepts: async (file, ext) => {
        if (ext !== 'json') {
          return false;
        }
        try {
          return !isLottie(JSON.parse(await file.text()));
        } catch {
          return true;
        }
      },
      open: async (sdk, file) => {
        const text = await file.text();
        if (!(await sdk.home.mayReplace(file.name))) {
          return;
        }
        await (sdk.home.active ? sdk.home.read(text, file.name) : sdk.engine.scene.loadFromString(text));
      },
    },
  ],
  async start(sdk) {
    if (sdk.home.wanted) {
      await sdk.addDefaultAssetSources();
      await sdk.home.start();
    }
  },
  setup(sdk) {
    projectsActions(sdk);
    projectsControls(sdk);
    projectsShortcuts(sdk);
    projectsPanels(sdk);
  },
};
