/** What is drawn over the picture in a viewer. Never part of an export. */
import type { GuideViewer } from '../../scene/canvas/guides';
import type { Mixframe } from '../../editor/sdk';
export const OVERLAYS = [
  ['safe', 'Safe margins', '90% for action, 80% for titles'],
  ['cross', 'Crosshair', 'The middle of the frame'],
  ['thirds', 'Rule of thirds', ''],
  ['grid', 'Grid', ''],
  ['rulers', 'Rulers', 'Drag out of a ruler for a guide'],
  ['guides', 'Guides', 'Your own lines. Clips snap to them'],
] as const;
export type OverlayId = (typeof OVERLAYS)[number][0];
const key = (v: GuideViewer): string => `nle.overlays.${v}`;
/** Guides show unless they were turned off, since they are only there once someone made them. */
export const overlaysOf = (sdk: Mixframe, v: GuideViewer): OverlayId[] =>
  sdk.ui.hasFeature('overlays') ? sdk.ui.getGlobalStateValue<OverlayId[]>(key(v), ['guides']) : [];
export function overlay(
  sdk: Mixframe,
  v: GuideViewer,
  id: OverlayId,
  on = !overlaysOf(sdk, v).includes(id),
): void {
  const rest = overlaysOf(sdk, v).filter((x) => x !== id);
  sdk.ui.setGlobalStateValue(key(v), on ? [...rest, id] : rest);
}
/** The viewer someone is working in. */
export const viewerOf = (sdk: Mixframe): GuideViewer =>
  sdk.ui.getGlobalStateValue('nle.source', null) &&
  sdk.ui.getGlobalStateValue('nle.viewer', 'source') === 'source' &&
  sdk.ui.getGlobalStateValue('nle.panel.on', 'record') !== 'record'
    ? 'source'
    : 'record';
/** Round steps, far enough apart to read. */
export function stepFor(pixels: number, apart = 56): number {
  const least = apart / pixels;
  for (let k = 1; ; k *= 10) {
    for (const n of [1, 2, 5]) {
      if (n * k >= least) {
        return n * k;
      }
    }
  }
}
