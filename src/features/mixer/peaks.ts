import { effectScope, watch } from 'vue';
import type { Mixframe } from '../../editor/sdk';

/** Looks for places that are too loud once editing pauses. */
export function watchPeaks(sdk: Mixframe): () => void {
  const { ui, engine } = sdk;
  const { model } = ui;
  let looking: ReturnType<typeof setTimeout> | undefined;
  let looked: unknown = null;
  function look(): void {
    clearTimeout(looking);
    if (!ui.hasFeature('peaks')) {
      looked = null;
      return;
    }
    looking = setTimeout(async () => {
      const p = engine.scene.getCurrentPage();
      const now = `${p}:${engine.store.version}`;
      if (p === null || now === looked) {
        return;
      }
      if (engine.runtime.isPlaying(p)) {
        look();
        return;
      }
      looked = now;
      try {
        const found = await engine.runtime.findPeaks(p, sdk.clock.value);
        if (found && ui.hasFeature('peaks')) {
          ui.setGlobalStateValue('nle.peaks', found);
        }
      } catch (e) {
        console.warn('The level check stopped', e);
      }
    }, 900);
  }
  const scope = effectScope();
  scope.run(() =>
    watch(() => [sdk.tick.value, model.preset, model.features, model.chosen], look, { immediate: true }),
  );
  return () => {
    clearTimeout(looking);
    scope.stop();
  };
}
