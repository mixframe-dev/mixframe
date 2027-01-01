import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';

export function timelineActions(sdk: Mixframe): void {
  const timeline = (factor: number) => (): void => {
    const now =
      sdk.ui.getGlobalStateValue('nle.timeline.scale', 0) ||
      sdk.ui.getGlobalStateValue('nle.timeline.fitted', 60);
    sdk.ui.setGlobalStateValue(
      'nle.timeline.scale',
      Math.min(
        600,
        Math.max(Math.min(2, sdk.ui.getGlobalStateValue('nle.timeline.fitted', 60)), now * factor),
      ),
    );
  };
  const { a } = actionKit(sdk);

  a('timeline.zoom.in', timeline(1.5));
  a('timeline.zoom.out', timeline(1 / 1.5));
  a('timeline.zoom.fit', () => sdk.ui.setGlobalStateValue('nle.timeline.scale', 0));
  a('timeline.zoom.toLevel', (n: number) => sdk.ui.setGlobalStateValue('nle.timeline.scale', n));
}
