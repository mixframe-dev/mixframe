import type { EditorFeature } from '../../editor/feature';
import { inspectorKit } from '../../editor/inspector/inspector-kit';
import type { Mixframe } from '../../editor/sdk';
import { EngineError } from '../../core/errors';

const TYPE = 'background-removal';

/** The picture a request is about: the one selected, or the only one there is to mean. */
function pictureOf({ engine: { block } }: Mixframe): number | null {
  const [id, ...more] = block.findAllSelected();
  const fill = id !== undefined && !more.length && block.supportsFill(id) ? block.getFill(id) : null;
  return fill !== null && block.getType(fill).endsWith('fill/image') ? id! : null;
}
/** Whether a picture has had its background removed. */
export const isCutOut = (sdk: Mixframe, id: number): boolean => sdk.generator.provenance(id)?.type === TYPE;
/** How far it is, in a few words, or null when nothing is going on. */
export function cuttingOut(sdk: Mixframe, id: number): string | null {
  const active = sdk.generator.active.get(id);
  if (active?.job.type !== TYPE) {
    return null;
  }
  const { progress, message } = active.job;
  return /^Download/.test(message ?? '') && progress !== undefined
    ? `${Math.round(progress * 100)}%`
    : 'Working';
}

/** Takes the background out of a picture, with whichever model is there for it, and puts it back. */
export const cutoutFeature: EditorFeature = {
  id: 'cutout',
  needs: { cutout: { met: ({ providers }) => providers.has(TYPE) } },
  setup(sdk) {
    const { engine, generator, ui } = sdk;
    const need = (layer?: number): number => {
      const id = layer ?? pictureOf(sdk);
      if (id === null || !engine.block.isValid(id)) {
        throw new EngineError('Select a picture first');
      }
      return id;
    };
    sdk.commands.register([
      {
        id: 'image.cutout',
        title: 'Remove the background',
        category: 'image',
        description:
          'Clears everything but the subject of a picture, which leaves the layers behind it in view. The original is kept.',
        params: { layer: { type: 'integer', description: 'A picture. Default: the selected one' } },
        enabled: () => sdk.providers.has(TYPE) || 'No model for this is connected',
        run: async ({ layer }: { layer?: number }) => {
          const id = need(layer);
          if (!isCutOut(sdk, id)) {
            const name = sdk.utils.generateBlockName(id);
            await (
              await generator.start(TYPE, { image: id })
            ).done;
            engine.block.setName(id, name);
          }
        },
      },
      {
        id: 'image.cutout.undo',
        title: 'Put the background back',
        category: 'image',
        params: { layer: { type: 'integer' } },
        run: ({ layer }: { layer?: number }) => generator.restore(need(layer)),
      },
    ]);
    sdk.actions.register('image.cutout', async () => {
      const id = need();
      const active = generator.active.get(id);
      if (active) {
        active.job.cancel();
      } else {
        await sdk.commands.run(isCutOut(sdk, id) ? 'image.cutout.undo' : 'image.cutout', { layer: id });
      }
    });
    inspectorKit(sdk).section(
      'cutout',
      (id) => ui.hasFeature('cutout') && pictureOf(sdk) === id,
      (b, id) =>
        b.Section('cutout', {
          children: () => {
            const busy = cuttingOut(sdk, id);
            b.Button('cutout', {
              icon: 'cutout',
              label: busy
                ? `${busy}. Stop`
                : isCutOut(sdk, id)
                  ? 'Put the background back'
                  : 'Remove the background',
              onClick: () => sdk.actions.run('image.cutout'),
            });
          },
        }),
    );
  },
};
