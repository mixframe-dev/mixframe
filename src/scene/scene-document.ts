import type { SavableDocument } from '../core/document';
import type { SceneState } from './document/types';
import type { SceneEngine } from './engine';

/** A scene as something that can be saved and opened, for `Project`. */
export function sceneDocument(
  engine: SceneEngine,
  /** Last changes to what is written. */
  lasting: (scene: string) => Promise<string> = (scene) => Promise.resolve(scene),
): SavableDocument<SceneState> {
  const { store, scene } = engine;
  return {
    get version() {
      return store.version;
    },
    get committed() {
      return store.committed;
    },
    get steps() {
      return store.steps;
    },
    mark: () => store.mark(),
    rollback: (to) => store.rollback(to),
    addUndoStep: () => store.addUndoStep(),
    squash: (from) => store.squash(from),
    on: (event, listener) => store.on(event, listener),
    saveToString: async () => lasting(await scene.saveToString()),
    async loadFromString(content) {
      await scene.loadFromString(content);
    },
    async replaceWithString(content) {
      store.replaceAsEdit(await scene.parse(content));
    },
  };
}
