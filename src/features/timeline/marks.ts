/** Markers and marks in the interface: what the ruler, the source viewer, clips and menus share. */
import type { Mixframe } from '../../editor/sdk';
/** What to use of a video. */
export type Take = 'both' | 'picture' | 'sound';
/** A marker, or the empty spot where one could go. `uri` is the file it is on; without one it is on the open sequence. */
export interface MarkerSpot {
  index: number | null;
  uri: string | null;
  time: number;
}
export const fpsOf = (sdk: Mixframe): number => {
  const s = sdk.engine.scene.get();
  return s === null ? 30 : sdk.engine.block.getFloat(s, 'scene/frameRate');
};
export const editMarker = (sdk: Mixframe, index: number, uri: string | null = null): void => {
  if (index >= 0) {
    sdk.ui.setGlobalStateValue('nle.marker', { index, uri });
  }
};
/** Adds one. Where there is one already, opens it instead, so pressing the key twice names a new marker. */
export function markAt(sdk: Mixframe, time: number, uri: string | null = null): void {
  const M = sdk.edits.markers;
  const there = M.near(time, 0.5 / fpsOf(sdk), uri);
  if (there >= 0) {
    editMarker(sdk, there, uri);
    return;
  }
  M.add({ name: 'Marker', time }, uri);
  sdk.engine.editor.addUndoStep();
}
export function markerMenu(sdk: Mixframe, e: MouseEvent, spot: MarkerSpot): void {
  e.preventDefault();
  e.stopPropagation();
  if (!sdk.ui.hasFeature('markers') || !sdk.ui.hasFeature('contextMenu')) {
    return;
  }
  const box = sdk.root!.shadowRoot!.querySelector('.editor')!.getBoundingClientRect();
  sdk.ui.setGlobalStateValue('nle.menu', {
    x: e.clientX - box.left,
    y: e.clientY - box.top,
    clip: null,
    marker: spot,
  });
}
/** Drag one along. Positions come from the list as it was, so passing another marker doesn't mix them up. */
export function markerDrag(sdk: Mixframe, index: number, uri: string | null): (time: number) => void {
  const M = sdk.edits.markers;
  const all = M.list(uri);
  const m = all[index]!;
  return (time) =>
    M.set(
      all.map((x) => (x === m ? { ...m, time: Math.max(0, time) } : x)),
      uri,
    );
}
