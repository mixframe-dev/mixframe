import { perEditor } from '../per-editor';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

/** What actions of several features share. */
export const actionKit = perEditor((sdk) => {
  const { engine } = sdk;
  const a = (id: string, fn: (...args: any[]) => unknown): void => sdk.actions.register(id, fn);
  const page = (): Id => {
    const p = engine.scene.getCurrentPage();
    if (p === null) {
      throw new Error('There is no scene yet');
    }
    return p;
  };
  return { a, page };
});
