/** The shelf of reusable clips, with a picture of each. */
import type { CompleteAssetResult } from '../../scene/api/asset';
import type { Block, DesignBlockId } from '../../scene/document/types';
import type { Mixframe } from '../../editor/sdk';

type Id = DesignBlockId;
export const SHELF = 'nle.reusable';
export const nameOfComponent = (sdk: Mixframe, id: Id): string => {
  const B = sdk.engine.block;
  const own = B.getName(id);
  const first = (x: Id): string =>
    B.getType(x).endsWith('/text')
      ? B.getString(x, 'text/text').split('\n')[0]!.trim()
      : (B.getChildren(x).map(first).find(Boolean) ?? '');
  return own || first(id) || sdk.utils.generateBlockName(id);
};

export function addReusable(sdk: Mixframe): () => void {
  const { engine } = sdk;
  const { store, components: C } = engine;
  const B = engine.block;
  const art = new Map<Id, { of: Block[]; url: string }>();
  const parts = (id: Id): Block[] => {
    const b = store.get(id);
    return [
      b,
      ...[b.fill, b.strokeFill ?? null, b.shape, b.blur, ...b.effects, ...b.modifiers, ...b.children].flatMap(
        (x) => (x === null ? [] : parts(x)),
      ),
    ];
  };
  /** The original alone, cut to where it is in the frame. */
  const picture = async (id: Id): Promise<string> => {
    const of = parts(id);
    const had = art.get(id);
    if (had && had.of.length === of.length && had.of.every((b, i) => b === of[i])) {
      return had.url;
    }
    const page = sdk.edits.page()!;
    const ev = engine.runtime.evaluator;
    const { blocks } = store.state;
    const main = blocks[id]!;
    const middle = Math.min(1.5, ev.raw<number>(id, 'playback/duration') / 2);
    const fill = blocks[page]!.fill;
    const state = {
      ...store.state,
      blocks: {
        ...blocks,
        [page]: {
          ...blocks[page]!,
          children: [id],
          props: { ...blocks[page]!.props, 'playback/duration': middle * 2 },
        },
        [id]: {
          ...main,
          parent: page,
          props: { ...main.props, 'playback/timeOffset': 0 },
          inAnimation: null,
          outAnimation: null,
          headTransition: null,
          tailTransition: null,
        },
        ...(fill !== null
          ? {
              [fill]: {
                ...blocks[fill]!,
                props: { ...blocks[fill]!.props, 'fill/color/value': { r: 0.16, g: 0.17, b: 0.2, a: 1 } },
              },
            }
          : {}),
      },
    };
    const full = await createImageBitmap(
      await engine.runtime.exportImage(page, {
        mimeType: 'image/png',
        targetHeight: 540,
        time: middle,
        snapshot: state,
        bare: true,
      }),
    );
    const k = full.height / B.getHeight(page);
    const box = ev.bounds(id, ev.start(id) + middle);
    const w = Math.max(box.width * 1.16, (box.height * 1.16 * 16) / 9, 160) * k;
    const h = (w * 9) / 16;
    const x = (box.x + box.width / 2) * k - w / 2;
    const y = (box.y + box.height / 2) * k - h / 2;
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const g = canvas.getContext('2d')!;
    g.fillStyle = 'rgb(41,43,51)';
    g.fillRect(0, 0, 320, 180);
    g.drawImage(full, (-x * 320) / w, (-y * 180) / h, (full.width * 320) / w, (full.height * 180) / h);
    full.close();
    const url = canvas.toDataURL('image/webp', 0.85);
    art.set(id, { of, url });
    return url;
  };
  engine.asset.addSource({
    id: SHELF,
    findAssets: async ({ query = '', page = 0, perPage }) => {
      const hits = C.all()
        .map((id) => ({ id, label: nameOfComponent(sdk, id) }))
        .filter((x) => x.label.toLowerCase().includes(query.toLowerCase()));
      const some = hits.slice(page * perPage, (page + 1) * perPage);
      const assets = await Promise.all(
        some.map(async ({ id, label }) => ({
          id: String(id),
          label,
          meta: {
            thumbUri: await picture(id).catch(() => ''),
            ...(art.has(id) ? {} : { thumbUri: undefined }),
          },
          payload: { component: id },
        })),
      );
      return {
        assets: assets as unknown as CompleteAssetResult[],
        currentPage: page,
        nextPage: (page + 1) * perPage < hits.length ? page + 1 : undefined,
        total: hits.length,
      };
    },
    applyAsset: async (a) => {
      const id = C.place(Number(a.id), sdk.edits.now());
      store.select([id]);
      return id;
    },
    removeAsset: (id) => {
      C.release(Number(id));
      engine.editor.addUndoStep();
    },
  });
  // Tell the shelf when an original came, went, or looks different.
  let was = '';
  let timer = 0;
  const off = store.on('change', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const all = C.all();
      for (const id of art.keys()) {
        if (!all.includes(id)) {
          art.delete(id);
        }
      }
      const now = all.map((id) => `${id}:${nameOfComponent(sdk, id)}`).join('|');
      const stale = all.some((id) => {
        const had = art.get(id);
        const of = parts(id);
        return had && (had.of.length !== of.length || had.of.some((b, i) => b !== of[i]));
      });
      if (now !== was || stale) {
        was = now;
        engine.asset.assetSourceContentsChanged(SHELF);
      }
    }, 500);
  });
  return () => {
    off();
    clearTimeout(timer);
  };
}
