import type { Mixframe } from '../sdk';

/** Opens the inspector at a section, so that something just added or picked has its settings in sight. */
export function showSection(sdk: Mixframe, tab: string, ...ids: string[]): void {
  const { ui } = sdk;
  if (!ui.hasFeature('inspector')) {
    ui.settingsElsewhere?.(tab, ids.at(-1));
    return;
  }
  ui.setGlobalStateValue('nle.inspector.tab', tab);
  ui.setGlobalStateValue('nle.side', 'design');
  if (ui.model.phone) {
    ui.closePanel('ly.img.panel.assetLibrary');
    ui.setGlobalStateValue('nle.sheet', 'design');
  }
  for (const id of ids) {
    ui.setGlobalStateValue(`nle.section.${id}`, true);
  }
  const last = ids.at(-1);
  if (last) {
    // It is drawn a moment later, and what is above it takes a moment to unfold.
    let until = performance.now() + 1000;
    let found = false;
    const follow = (): void => {
      const at = sdk.root?.shadowRoot?.querySelector(`.panel.right [data-section="${last}"]`);
      if (at && !found) {
        found = true;
        until = performance.now() + 400;
      }
      at?.scrollIntoView({ block: 'start' });
      if (performance.now() < until) {
        requestAnimationFrame(follow);
      }
    };
    requestAnimationFrame(follow);
  }
}
