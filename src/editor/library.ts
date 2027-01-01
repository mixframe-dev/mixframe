/** What features share to fill the library. */
import { basePicture } from '../scene/still/commands';
import { EngineError } from '../core/errors';
import type { AssetDefinition, AssetResult, CompleteAssetResult } from '../scene/api/asset';
import type { Color } from '../scene/document/types';
import type { Mixframe } from './sdk';

export type Style = Record<string, string>;
/** How a card without a thumbnail draws itself. */
export type CardArt = { class: string; style?: Style; text?: string };

export const labelOf = (a: AssetResult): string => (typeof a.label === 'string' ? a.label : '') || a.id;

export const asset = (
  id: string,
  label: string,
  group: string | null,
  kind: string,
  payload: Record<string, unknown>,
  meta: Record<string, unknown> = {},
): AssetDefinition =>
  ({
    id,
    label: { en: label },
    ...(group ? { groups: [group] } : {}),
    meta: { kind, ...meta },
    payload,
  }) as AssetDefinition;
export const rgb = (h: string, a = 1): Color => ({
  r: parseInt(h.slice(1, 3), 16) / 255,
  g: parseInt(h.slice(3, 5), 16) / 255,
  b: parseInt(h.slice(5, 7), 16) / 255,
  a,
});

/** Add a source with these in it, unless the host already made one by that name. */
export function addShelf(
  sdk: Mixframe,
  id: string,
  items: AssetDefinition[],
  apply: (a: CompleteAssetResult) => Promise<number | undefined>,
): void {
  const { asset: assets } = sdk.engine;
  if (assets.findAllSources().includes(id)) {
    return;
  }
  assets.addLocalSource(id, [], apply);
  for (const item of items) {
    assets.addAssetToSource(id, item);
  }
}

/** The selected clips that can take something from the library. */
export function selectedFor(sdk: Mixframe, what: string): number[] {
  const { block: B } = sdk.engine;
  const ids = B.findAllSelected().filter((id) =>
    (what === 'an effect' ? /\/(graphic|text|group|adjustment)$/ : /\/(graphic|text|group)$/).test(
      B.getType(id),
    ),
  );
  const page = sdk.engine.scene.getCurrentPage();
  if (!B.findAllSelected().length && sdk.engine.runtime.evaluator.still && page !== null) {
    const base = basePicture(sdk, page);
    if (base !== null) {
      sdk.engine.store.select([base]);
      return [base];
    }
  }
  if (!ids.length) {
    throw new EngineError(`Select a clip first, then pick ${what}`);
  }
  return ids;
}
