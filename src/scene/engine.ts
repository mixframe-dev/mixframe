import type { MediaRuntime, WatermarkSetting } from './runtime';
import { AssetAPI } from './api/asset';
import { EditorAPI, EventAPI, SceneAPI } from './api/scene';
import { keepLocked } from './document/locks';
import { VariableAPI } from './document/variables';
import { BlockAPI } from './api/block';
import { carryWords } from './captions/captions';
import { Components } from './templates/components';
import { Edits } from './edits';
import { carryLinks, keepApart } from './timeline/cuts';
import { registerLibrary } from './effects/library';
import { learnShaders } from './effects/shaders';
import { Store } from './document/store';
import { guard } from './api/unsupported';
import {
  assetMore,
  type AssetMore,
  blockMore,
  type BlockMore,
  editorMore,
  type EditorMore,
  sceneMore,
  type SceneMore,
} from './api/extras';
import { blockFiner, type BlockFiner } from './api/path-and-style';

/** Add calls to an API object, bound so that they work on their own too. */
const join = <A extends object, M extends object>(api: A, more: M): A & M => {
  for (const [k, v] of Object.entries(more)) {
    if (!(k in api)) {
      Object.defineProperty(api, k, {
        value: typeof v === 'function' ? v.bind(more) : v,
        enumerable: false,
        configurable: true,
        writable: true,
      });
    }
  }
  return api as A & M;
};

export interface EngineConfiguration {
  baseURL?: string;
  userId?: string;
  license?: string;
  historyLimit?: number;
  /** Words or a picture over every export: `'Made with Acme'`, `{ image: '/logo.png', position: 'center' }`, or a function that says which, by plan for example. */
  watermark?: WatermarkSetting;
}
export interface EnginePlugin {
  name: string;
  version: string;
  initialize(context: { engine: SceneEngine }): void | Promise<void>;
  dispose?(context: { engine: SceneEngine }): void | Promise<void>;
}

/** A scene and everything that can be done to it. What plays and draws it is handed in, so this runs anywhere. */
export abstract class SceneEngine {
  readonly version = __VERSION__;
  /** @internal */
  readonly store: Store;
  /** @internal */
  readonly runtime: MediaRuntime;
  /** Clips that are used many times and follow one original. */
  readonly components: Components;
  readonly block: BlockAPI & BlockMore & BlockFiner;
  readonly scene: SceneAPI & SceneMore;
  readonly editor: EditorAPI & EditorMore;
  readonly event: EventAPI;
  readonly asset: AssetAPI & AssetMore;
  readonly variable: VariableAPI;
  private helper: Edits | null = null;
  /** Editing actions that span several calls: cutting, bins, markers, captions, templates. */
  get edits(): Edits {
    return (this.helper ??= new Edits(this));
  }

  /** @internal */
  set edits(e: Edits) {
    this.helper = e;
  }

  private plugins = new Map<string, EnginePlugin>();

  /** Another engine of the same kind with an empty scene, for work on the side. */
  abstract fresh(): SceneEngine;

  protected constructor(
    private readonly config: EngineConfiguration,
    createRuntime: (store: Store, resolve: (uri: string) => string) => MediaRuntime,
  ) {
    registerLibrary();
    this.store = new Store(config.historyLimit);
    this.editor = guard('editor', join(new EditorAPI(this.store), editorMore(this)));
    if (config.baseURL) {
      this.editor.setSetting('basePath', config.baseURL);
    }
    this.runtime = createRuntime(this.store, (uri) => this.editor.getAbsoluteURI(uri));
    this.runtime.watermark = config.watermark ?? null;
    this.block = guard(
      'block',
      join(
        join(
          new BlockAPI(
            this.store,
            this.runtime.evaluator,
            this.runtime,
            () => this.edits,
            (uri) => this.editor.getAbsoluteURI(uri),
          ),
          blockMore(this),
        ),
        blockFiner(this),
      ),
    );
    this.scene = guard(
      'scene',
      join(new SceneAPI(this.store, this.runtime.evaluator, this.block, this.runtime), sceneMore(this)),
    );
    this.event = new EventAPI(this.store);
    this.variable = guard('variable', new VariableAPI(this.store, this.block));
    this.asset = guard('asset', join(new AssetAPI(this.block, this.scene), assetMore(this)));
    this.asset.steps = this.asset.middle;
    this.asset.blockSteps = this.asset.middleBlock;
    this.scene.templates = () => this.edits.templates;
    this.asset.inside = {
      root: () => this.edits.root(),
      startAt: (id, time) => this.edits.startAt(id, time),
    };
    this.block.connect(this);
    // Before anything else looks at a document that was just put in place.
    this.store.on('settled', () => learnShaders(this.store.all()));
    this.components = new Components(this);
    this.store.beforeStep = () => {
      const locked = keepLocked(this);
      if (locked) {
        this.store.revert();
        this.store.emit('locked', locked);
        return;
      }
      this.components.follow();
      carryLinks(this);
      keepApart(this);
      carryWords(this);
      this.edits.spoken.follow();
      this.components.follow();
    };
    this.store.on('active', () => this.runtime.showPage(this.scene.getCurrentPage()));
    this.store.on('change', () => this.runtime.showPage(this.scene.getCurrentPage()));
  }

  /** A bare canvas showing the current page, for hosts that build their own interface. */
  createCanvas(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      if (!width || !height) {
        return;
      }
      if (canvas.dataset.live) {
        this.runtime.resize(width, height);
      } else {
        canvas.dataset.live = '1';
        this.runtime.attach(canvas, { width, height });
      }
    });
    observer.observe(canvas);
    return canvas;
  }

  async addPlugin(plugin: EnginePlugin): Promise<void> {
    await plugin.initialize({ engine: this });
    this.plugins.set(plugin.name, plugin);
  }

  async removePlugin(name: string): Promise<boolean> {
    const p = this.plugins.get(name);
    await p?.dispose?.({ engine: this });
    return this.plugins.delete(name);
  }

  getPlugins(): { name: string; version: string }[] {
    return [...this.plugins.values()].map(({ name, version }) => ({ name, version }));
  }

  getBaseURL(): string {
    return this.config.baseURL ?? '';
  }

  dispose(): void {
    for (const name of [...this.plugins.keys()]) {
      void this.removePlugin(name);
    }
    this.runtime.dispose();
  }
}
