import { perEditor } from '../per-editor';
import type { ButtonOptions } from '../components/builder';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

/** What controls of several features share. */
export const barKit = perEditor((sdk) => {
  const { ui, engine } = sdk;
  const page = (): Id | null => engine.scene.getCurrentPage();
  const run = (action: string) => () => sdk.actions.run(action);
  /** A one-button component. `label`, `icon` and `onClick` can be overridden from an order entry. */
  const button = (id: string, make: () => ButtonOptions | null): void =>
    ui.registerComponent(id, ({ builder, payload = {} }) => {
      const o = make();
      const { label, icon, onClick } = payload as ButtonOptions;
      if (o) {
        builder.Button(id, {
          variant: 'plain',
          ...o,
          ...(label ? { label } : {}),
          ...(icon ? { icon } : {}),
          ...(onClick ? { onClick } : {}),
        });
      }
    });
  return { page, run, button };
});
