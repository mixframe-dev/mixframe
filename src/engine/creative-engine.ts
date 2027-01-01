import { Runtime } from '../render/runtime';
import { type EngineConfiguration, SceneEngine } from '../scene/engine';

/** The editor without its interface: document, playback and export. */
export class CreativeEngine extends SceneEngine {
  static readonly version = __VERSION__;
  declare readonly runtime: Runtime;

  private constructor(config: EngineConfiguration) {
    super(config, (store, resolve) => new Runtime(store, resolve));
  }

  static async init(config: EngineConfiguration = {}): Promise<CreativeEngine> {
    return new CreativeEngine(config);
  }

  fresh(): CreativeEngine {
    return new CreativeEngine({});
  }
}
