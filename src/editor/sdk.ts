import { Agent } from '../ai/agent/agent';
import { defineModelType } from '../ai/model-types';
import { type RunContext, Providers, type Result } from '../ai/providers';
import { mergeModels } from '../ai/registry/registry';
import { cloudProviders, described } from '../ai/services/cloud';
import { type OpenAIOptions, openaiCompatible, discover } from '../ai/services/openai';
import { browserCutout, cutoutWithinReach } from '../ai/vision/cutout';
import { whisperHere, whisperWithinReach, browserWhisper } from '../ai/speech/whisper';
import { canSpeakHere, modelsWithinReach, browserSpeech } from '../ai/speech/zonos';
import { Voices } from '../ai/voices/voices';
import { EngineError } from '../core/errors';
import { ActionsAPI } from './api/actions';
import { FeatureAPI } from './api/features';
import { InternationalizationAPI } from './api/i18n';
import { ShortcutsAPI } from './api/shortcuts';
import type { EditorPlugin, Configuration, ExportOptions } from './api/types';
import { UserInterfaceAPI, OPEN_TO_ALL, MAKER_ONLY, PER_CLIP, text } from './api/user-interface';
import { UtilsAPI } from './api/utils';
import type { Importer, Exporter, PluginSettings } from './plugins';
import type { CardArt } from './library';
import type { EditorFeature, EditorTool, FeatureServices, FileOpener, Region, RegionPart } from './feature';
import type { EditorProduct } from './product';
import { Connections } from './services/connections';
import { Consent } from './services/consent';
import { ExportQueue } from './services/export-queue';
import Editor from './shell/Editor.vue';
import type { KeyPreset, OwnKeys } from './state/keymap';
import { type Feature, FEATURES } from './state/presets';
import base from './theme/base.css?inline';
import components from './theme/components.css?inline';
import { Lasting } from '../scene/media/lasting';
import { loadFont } from './theme/font';
import shell from './theme/shell.css?inline';
import { CreativeEngine } from '../engine/creative-engine';
import { ToolHost } from '../scene/agent/tools';
import type { AssetDefinition, AssetResult } from '../scene/api/asset';
import { joinScene } from '../scene/collaboration/collaboration';
import { type SceneCommands, createSceneCommands } from '../scene/command-context';
import { builtinCommands } from '../scene/commands';
import { isTemplate } from '../scene/document/locks';
import type { Unsubscribe, DesignBlockId } from '../scene/document/types';
import { Edits } from '../scene/edits';
import type { EnginePlugin } from '../scene/engine';
import { Generator } from '../scene/generation';
import { sceneDocument } from '../scene/scene-document';
import type { Callable } from '../scene/services';
import { openAt } from '../storage/places';
import { Project } from '../storage/project';
import { type Storage, openStorage, openProjects } from '../storage/storage';
import { shallowRef, ref, shallowReactive, type App, type Component, markRaw, createApp } from 'vue';

type Id = DesignBlockId;

for (const [id, label] of [
  ['render', 'Export'],
  ['media', 'Convert media'],
] as const) {
  defineModelType({ id, label, group: 'Services', output: 'data', inputs: {}, panel: false });
}

export type Predicate =
  | boolean
  | ((context: {
      engine: CreativeEngine;
      isPreviousEnable: (c?: unknown) => boolean;
      defaultPredicate: () => boolean;
    }) => boolean);

export type { RunContext };

// What features add shows up on the editor itself, such as `editor.dialogue`.
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging, @typescript-eslint/no-empty-object-type
export interface Mixframe extends FeatureServices {}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class Mixframe {
  static readonly version = __VERSION__;
  readonly version = __VERSION__;
  /** Bumped on every change; reading it makes a render follow the document. @internal */
  readonly tick = shallowRef(0);
  /** Inside a computed value or a template: work it out again when the document or the interface changes. */
  watchDocument(): void {
    void this.tick.value;
  }

  /** The playhead, in seconds. @internal */
  readonly clock = ref(0);
  /** Editing tools: trims, cuts, links, nests, color, sound and masks. */
  readonly edits: Edits;
  readonly ui: UserInterfaceAPI;
  readonly actions = new ActionsAPI();
  readonly feature: FeatureAPI;
  readonly features: FeatureAPI;
  readonly i18n: InternationalizationAPI;
  readonly shortcuts: ShortcutsAPI;
  readonly utils: UtilsAPI;
  /** Every action by name, with typed inputs. */
  readonly commands: SceneCommands;
  /** Connected models. */
  readonly providers = new Providers();
  /** Voices to speak with. */
  readonly voices: Voices;
  /** What people have to agree to first. @internal */
  readonly consent = new Consent(this);
  /** Cloud services people connected with a key of their own. */
  readonly connections: Connections;
  /** Runs a model and puts the result on the timeline. */
  readonly generator: Generator;
  /** What the assistant and outside agents can do. */
  readonly tools: ToolHost;
  readonly agent: Agent;
  readonly project: Project;
  storage: Storage | null;
  /** Keep files somewhere else from now on. */
  useStorage(s: Storage | null): void {
    this.storage = s ?? this.given;
  }

  private readonly given: Storage | null;
  /** Files being made while editing goes on. */
  readonly exports = new ExportQueue();
  /** Told about every file that was added to the project. @internal */
  readonly onFile = new Set<(uri: string, file: File) => void>();
  /** @internal */
  readonly importers = shallowReactive<Importer[]>([]);
  /** @internal */
  readonly exporters = shallowReactive<Exporter[]>([]);
  /** @internal */
  readonly pluginSettings = shallowReactive(new Map<string, PluginSettings>());
  /** Your render and media services, run with the same progress, cancel and retry as models. */
  private readonly services = new Providers();
  private app: App | null = null;
  private frame = 0;
  private queued = false;
  private off: Unsubscribe[] = [];
  private plugins = new Map<string, EditorPlugin>();

  /** Use `create`. @internal */
  constructor(
    readonly engine: CreativeEngine,
    private readonly host: HTMLElement,
    readonly config: Configuration,
    readonly product: EditorProduct,
  ) {
    markRaw(this);
    markRaw(engine);
    this.addServices();
    this.edits = new Edits(engine);
    engine.asset.added = async (id) => {
      // Assets land on the page; inside an open nested sequence they belong to it.
      const E = this.edits;
      const B = engine.block;
      const root = E.root();
      const at = engine.runtime.evaluator.start(id);
      const t = B.getParent(id);
      if (root !== null && root !== E.page() && t !== null && B.getParent(t) === E.page()) {
        B.appendChild(root, t);
        E.startAt(id, at);
      }
      return E.cuts.separate(id);
    };
    // Lists worked out from the document must not outlive what they name, not even until the next microtask.
    this.off.push(
      engine.store.on('gone', () => {
        this.tick.value++;
      }),
    );
    this.i18n = new InternationalizationAPI(product.phrase);
    this.ui = new UserInterfaceAPI(() => this.invalidate(), product.switches);
    this.feature = this.features = new FeatureAPI(engine, () => this.invalidate());
    this.ui.withheld = (f) => {
      if (this.idle(f)) {
        return true;
      }
      const { editor, block: B, store } = engine;
      const role = editor.getRole();
      if (role === 'Creator' || (role === 'Adopter' && !isTemplate(store.state))) {
        return false;
      }
      return !(
        OPEN_TO_ALL.has(f) ||
        (role === 'Adopter' &&
          (B.isAllowedByScope(engine.scene.get() ?? store.state.scene ?? 0, 'editor/add')
            ? !MAKER_ONLY.has(f)
            : store.selection.length > 0 && PER_CLIP.has(f)))
      );
    };
    engine.store.on('locked', () =>
      this.ui.showNotification({
        type: 'info',
        message: 'This part of the template is locked',
        duration: 'short',
      }),
    );
    this.shortcuts = new ShortcutsAPI(engine, () => this.invalidate(), product.keys);
    this.utils = new UtilsAPI(this);
    const headers = config.auth?.headers;
    const can = config.auth?.can ?? (() => true);
    this.storage = this.given = config.storage ? openStorage(config.storage, headers) : null;
    if (this.storage?.resolve || config.places) {
      engine.editor.setURIResolver((uri, fallback) => fallback(this.storage?.resolve?.(uri) ?? openAt(uri)));
    }
    this.providers.hooks = {
      headers,
      allow: config.usage?.allow,
      record: (e) => {
        config.usage?.record?.(e);
        config.log?.({ name: 'job', ...e });
      },
      runner: config.jobs?.run,
    };
    this.providers.allowed = (type) => can(`provider:${type}`);
    this.services.hooks = { headers };
    for (const type of ['render', 'media'] as const) {
      const s = config[type] as Callable<any> | undefined;
      if (s) {
        this.services.register(type, typeof s === 'function' ? { id: type, run: s } : { id: type, ...s });
      }
    }
    this.voices = new Voices(this.providers, config.voices);
    this.providers.hooks.prepare = async (type, p, input) => {
      // However a request got here, a person agreed to the copying and to the download.
      if (type === 'speech-edit' || (type === 'text-to-speech' && input.sample)) {
        this.consent.needVoices();
      }
      if (p.setup && !(await this.consent.download(type, p))) {
        throw new EngineError('It has to be downloaded first');
      }
      return this.voices.prepare(type, p, input);
    };
    if (config.providers) {
      this.providers.register(config.providers);
    }
    for (const x of config.openai === undefined ? [] : [config.openai].flat()) {
      const o: OpenAIOptions = typeof x === 'string' ? { baseURL: x } : x;
      const with_ = { ...o, headers: o.headers ?? headers };
      if (o.models) {
        this.providers.register(openaiCompatible(with_ as never));
      } else {
        void discover(with_).then(
          (m) => this.providers.register(m),
          (e) => {
            console.error(e);
            this.ui.showNotification({ type: 'warning', message: 'The AI services could not be reached' });
          },
        );
      }
    }
    if (config.speech?.browser) {
      const o = typeof config.speech.browser === 'object' ? config.speech.browser : {};
      void (
        o.engine
          ? Promise.resolve({ ok: true as const })
          : canSpeakHere().then(async (can) =>
              can.ok && !(await modelsWithinReach(o))
                ? { ok: false as const, reason: 'The model files can’t be reached from this page' }
                : can,
            )
      ).then((can) => {
        if (can.ok) {
          this.providers.register(browserSpeech(o));
          if (o.preload) {
            this.prepare();
          }
        } else {
          console.info(`Speech on this computer is not offered: ${can.reason}`);
        }
      });
    }
    const registry = mergeModels(config.models);
    for (const c of config.cloud ? [config.cloud].flat() : []) {
      const with_ = {
        ...c,
        headers: {
          ...(typeof headers === 'object' && c.baseURL ? (headers as Record<string, string>) : {}),
          ...c.headers,
        },
      };
      const off = this.providers.register(cloudProviders(with_, registry));
      void described(with_, registry, AbortSignal.timeout(60000)).then(
        (d) => {
          if (d) {
            off();
            this.providers.register(cloudProviders(d, registry));
          }
        },
        () => {},
      );
    }
    this.connections = new Connections(
      this,
      config.connections
        ? {
            ...(product.purposes ? { purposes: product.purposes } : {}),
            ...(config.connections === true ? {} : config.connections),
          }
        : null,
      registry,
    );
    void this.connections.load();
    if (config.transcription?.browser) {
      const given = typeof config.transcription.browser === 'object' ? config.transcription.browser : {};
      const o = {
        ...given,
        agreed:
          config.transcription.background === true || typeof config.transcription.background === 'object',
      };
      void whisperHere(o).then(async (here) => {
        const out =
          here.ok && !given.worker && !(await whisperWithinReach(o, here.model))
            ? { ok: false as const, reason: 'The model files can’t be reached from this page' }
            : here;
        if (out.ok) {
          this.providers.register(browserWhisper({ ...o, here: out }));
          if (o.preload) {
            this.prepare(['speech-to-text'], 'whisper');
          }
        } else {
          console.info(`Writing down speech on this computer is not offered: ${out.reason}`);
        }
      });
    }
    if (config.cutout?.browser) {
      const o = typeof config.cutout.browser === 'object' ? config.cutout.browser : {};
      void (o.worker ? Promise.resolve(true) : cutoutWithinReach(o)).then((ok) => {
        if (ok) {
          this.providers.register(browserCutout(o));
        } else {
          console.info(
            'Cutting out on this computer is not offered: the model can’t be reached from this page',
          );
        }
      });
    }
    this.edits.interchange.store = (file) =>
      this.actions.run<AssetDefinition>('uploadFile', file, () => {}, {});
    this.commands = createSceneCommands(engine, this.edits);
    this.commands.allow = (id) => can(`command:${id}`);
    this.commands.register(builtinCommands());
    this.actions.command = (id, params) =>
      this.commands.get(id) ? this.commands.run(id, params as never) : null;
    this.commands.onRun((e) => config.log?.({ name: 'command', id: e.id }));
    this.generator = new Generator(engine, this.edits, this.providers, () => this.storage);
    this.tools = new ToolHost(engine, this.commands, this.providers, this.generator);
    this.agent = new Agent(engine.store, this.tools, this.providers, config.agent);
    const self = config.auth?.user ?? {
      id: `guest-${Math.random().toString(36).slice(2, 10)}`,
      name: 'Guest',
    };
    const lasting = new Lasting(() => this.storage);
    this.project = new Project(
      sceneDocument(engine, (scene) => lasting.of(scene)),
      config.projects ? openProjects(config.projects, headers) : null,
      config.collaboration ? joinScene(engine, config.collaboration, self) : null,
      config.project,
    );
    this.off.push(
      engine.store.on('active', () => {
        const s = engine.scene.get();
        if (s !== null) {
          for (const k of engine.block.findAllMetadata(s)) {
            if (k.startsWith('proxy:')) {
              engine.runtime.proxies.set(k.slice(6), engine.block.getMetadata(s, k));
            }
          }
        }
      }),
    );
    const relink = (): void => {
      this.linked.value = [...this.needs.keys()].filter((f) => !this.lacking(f)).join();
    };
    relink();
    this.off.push(
      this.generator.onChange(() => this.invalidate()),
      this.providers.onChange(() => {
        relink();
        this.invalidate();
      }),
    );
    for (const e of ['change', 'history', 'selection', 'active', 'state', 'settings', 'zoom'] as const) {
      this.off.push(engine.store.on(e, () => this.invalidate()));
    }
  }

  /** Which features need something connected first, such as a model. */
  private get needs(): Map<Feature, NonNullable<NonNullable<EditorFeature['needs']>[Feature]>> {
    return new Map(this.product.features.flatMap((f) => Object.entries(f.needs ?? {}) as [Feature, never][]));
  }

  /** Parts that need a model stay out of sight everywhere until one is connected, unless people can connect one themselves. */
  private idle(f: Feature): boolean {
    const need = this.needs.get(f);
    return !!need && (void this.linked.value, !need.met(this)) && !need.offered?.(this);
  }

  /** Changes only when a model that brings a part of the editor with it comes or goes, so the bars redraw then and not on every edit. */
  private linked = ref('');
  private lacking(f: Feature): boolean {
    return !this.needs.get(f)?.met(this);
  }

  /** Whether a command has nothing to work with right now. @internal */
  lacks(command: string): boolean {
    return this.product.features.some((f) => f.lacks?.(this, command));
  }

  /** Whether the interface shows, and not only the picture. @internal */
  get interfaceShown(): boolean {
    return (
      !this.config.ui?.hide &&
      this.ui.getGlobalStateValue('nle.interface', true) &&
      !this.ui.getGlobalStateValue('nle.preview', false)
    );
  }

  /** The pointer tools that are on, in order. @internal */
  get pointerTools(): EditorTool[] {
    return this.product.features
      .flatMap((f) => f.tools ?? [])
      .filter((tool) => !tool.needs || this.ui.hasFeature(tool.needs))
      .sort((a, b) => a.order - b.order);
  }

  get pointerTool(): string {
    return this.ui.getGlobalStateValue<string>('nle.tool', 'select');
  }

  /** Pick up a pointer tool. */
  usePointerTool(id: string): void {
    this.ui.setGlobalStateValue('nle.tool', id);
    this.ui.setGlobalStateValue('nle.tool.one', false);
  }

  /** Editors on one site keep what they remember apart. @internal */
  nameInStorage(name: string): string {
    return `${this.product.id === 'video' ? 'nle' : this.product.id}.${name}`;
  }

  /** What features put in one place of the window. @internal */
  partsOf(region: Region): RegionPart[] {
    return this.product.features.flatMap((f) => f.regions?.[region] ?? []);
  }

  /** A control that a feature brings. @internal */
  controlOf(name: string): Component | undefined {
    return this.product.features.find((f) => f.controls?.[name])?.controls![name];
  }

  /** What opens a dropped file, if a feature does. @internal */
  async openerOf(file: File, extension: string): Promise<FileOpener | undefined> {
    for (const opener of this.product.features.flatMap((f) => f.opens ?? [])) {
      if (await opener.accepts(file, extension)) {
        return opener;
      }
    }
    return undefined;
  }

  /** How a library card without a thumbnail looks. @internal */
  cardOf(asset: AssetResult): CardArt | null {
    const kind = String(asset.meta?.kind);
    return this.product.features.find((f) => f.cards?.[kind])?.cards![kind]!(asset) ?? null;
  }

  private addServices(): void {
    for (const { services = {} } of this.product.features) {
      for (const [name, make] of Object.entries(services) as [string, (sdk: Mixframe) => unknown][]) {
        let made: unknown;
        Object.defineProperty(this, name, { get: () => (made ??= make(this)) });
      }
    }
  }

  /** Speech gets ready once the editor itself has settled, and never while something plays. */
  private prepare(types = ['text-to-speech', 'speech-edit'], provider = 'zonos3-mini'): void {
    const stop = new AbortController();
    this.off.push(() => stop.abort());
    const calm = (): Promise<void> =>
      new Promise((ok) => {
        const look = (): void => {
          const p = this.edits.page();
          if (stop.signal.aborted) {
            return;
          }
          if (p !== null && this.engine.block.isPlaying(p)) {
            setTimeout(look, 1000);
          } else {
            ok();
          }
        };
        setTimeout(look, 1500);
      });
    void (async () => {
      for (const type of types) {
        await calm();
        await this.providers.warm(type, { provider, signal: stop.signal });
      }
    })().catch((e) => {
      if (!stop.signal.aborted) {
        console.info(`Speech could not be prepared: ${(e as Error).message}`);
      }
    });
  }

  /** What this class creates. Each product is a class of its own. */
  static readonly product: EditorProduct | null = null;

  /** Put an editor into an element. The element decides the size. */
  static async create<T extends typeof Mixframe>(
    this: T,
    container: HTMLElement | string,
    config: Configuration = {},
  ): Promise<InstanceType<T>> {
    const element =
      typeof container === 'string' ? document.querySelector<HTMLElement>(container) : container;
    if (!element) {
      throw new EngineError(`No element matches "${String(container)}"`);
    }
    const { product } = this;
    if (!product) {
      throw new TypeError('Create one of the products, such as the video editor');
    }
    const sdk = new this(await CreativeEngine.init(config), element, config, product) as InstanceType<T>;
    if (config.role) {
      sdk.engine.editor.setRole(config.role);
    }
    if (config.i18n) {
      sdk.i18n.setTranslations(config.i18n);
    }
    if (config.locale) {
      sdk.i18n.setLocale(config.locale);
    }
    if (config.ui?.scale) {
      sdk.ui.setScale(config.ui.scale);
    }
    sdk.ui.setTheme(config.theme ?? 'dark');
    // Keys and feature choices belong to the person, so this browser remembers them unless the host does.
    const keep = config.ui?.remember !== false;
    const saved = <T>(name: string): T | null => {
      try {
        return keep ? (JSON.parse(localStorage.getItem(name) ?? 'null') as T) : null;
      } catch {
        return null;
      }
    };
    const save = (name: string, v: unknown): void => {
      if (keep) {
        try {
          localStorage.setItem(name, JSON.stringify(v));
        } catch {
          /* Storage is off here. */
        }
      }
    };
    const given = config.ui?.shortcuts;
    const { usual } = sdk.shortcuts.keymap.set;
    const keys =
      saved<{ preset: KeyPreset; own: OwnKeys }>(sdk.nameInStorage('keys')) ??
      (typeof given === 'string'
        ? { preset: given, own: {} }
        : { preset: given?.preset ?? usual, own: given?.own ?? {} });
    try {
      sdk.shortcuts.setPreset(keys.preset, keys.own);
    } catch {
      sdk.shortcuts.setPreset(usual);
    }
    sdk.shortcuts.onChange((k) => save(sdk.nameInStorage('keys'), k));
    const picked = saved<Partial<Record<Feature, boolean>>>(sdk.nameInStorage('features'));
    if (picked) {
      sdk.ui.choose(
        Object.fromEntries(Object.entries(picked).filter(([f]) => FEATURES.includes(f as Feature))),
      );
    }
    sdk.ui.onChoose((c) => save(sdk.nameInStorage('features'), c));
    for (const [id, name] of [
      ['nle.bins.fields', 'nle.columns'],
      ['nle.bins.widths', 'nle.columns.widths'],
    ] as const) {
      const v = saved(name) ?? (id === 'nle.bins.fields' ? config.ui?.fields : null);
      if (v) {
        sdk.ui.setGlobalStateValue(id, v);
      }
      sdk.ui.onGlobalStateChanged(id, (x) => save(name, x));
    }
    if (config.ui?.side) {
      sdk.ui.setGlobalStateValue('nle.side', config.ui.side);
    }
    if (config.ui?.preset) {
      sdk.ui.setPreset(config.ui.preset);
    }
    if (config.ui?.features) {
      sdk.ui.setFeatures(config.ui.features);
    }
    for (const feature of sdk.product.features) {
      const stop = feature.setup?.(sdk);
      if (stop) {
        sdk.off.push(stop);
      }
    }
    sdk.product.arrange(sdk);
    for (const [name, content] of Object.entries(config.slots ?? {})) {
      sdk.ui.setSlot(name, content);
    }
    for (const [id, fn] of Object.entries(config.actions ?? {})) {
      sdk.actions.register(id, fn);
    }
    for (const p of config.plugins ?? []) {
      await sdk.addPlugin(p);
    }
    sdk.mount();
    if (config.project?.id) {
      await sdk.project.open(config.project.id);
    }
    for (const feature of sdk.product.features) {
      await feature.start?.(sdk);
    }
    void sdk.engine.runtime.capabilities().then(
      (c) => {
        const lacks = !c.webgl
          ? 'This browser has no WebGL, so the picture can’t be drawn'
          : !c.playsVideo || !c.playsH264
            ? 'This browser can’t play most video files. A current Chrome, Edge, Safari or Firefox can'
            : '';
        if (lacks) {
          sdk.ui.showNotification({ type: 'warning', message: lacks, duration: 'long' });
        }
      },
      () => {},
    );
    return sdk;
  }

  /** @internal */
  invalidate(): void {
    if (this.queued) {
      return;
    }
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.tick.value++;
    });
  }

  /** The element that carries the shadow root; slotted content lives directly inside it. @internal */
  root: HTMLElement | null = null;
  private mount(): void {
    const own = this.host.localName.includes('-');
    const root = (this.root = own ? this.host : document.createElement('div'));
    loadFont();
    if (!own) {
      root.style.cssText = 'display:block;width:100%;height:100%;position:relative';
      for (const c of [...this.host.children]) {
        if (c.slot) {
          root.append(c);
        }
      }
    }
    const shadow = root.shadowRoot ?? root.attachShadow({ mode: 'open' });
    shadow.replaceChildren();
    const style = document.createElement('style');
    style.textContent = [
      base,
      components,
      shell,
      ...this.product.features.map((feature) => feature.styles ?? ''),
      this.config.ui?.css ?? '',
    ].join('\n');
    shadow.append(style, ...this.styles);
    for (const href of this.config.ui?.stylesheets ?? []) {
      shadow.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href }));
    }
    const target = document.createElement('div');
    target.style.height = '100%';
    shadow.append(target);
    if (!own) {
      this.host.append(root);
    }
    this.app = createApp(Editor, { sdk: this });
    this.app.mount(target);
    let last = -1;
    let playing = false;
    const follow = (): void => {
      this.frame = requestAnimationFrame(follow);
      const page = this.engine.scene.getCurrentPage();
      const t = page === null ? 0 : this.engine.block.getPlaybackTime(page);
      const p = page !== null && this.engine.block.isPlaying(page);
      if (t !== last) {
        last = t;
        this.clock.value = t;
        if (!p) {
          this.invalidate();
        }
      }
      if (p !== playing) {
        playing = p;
        this.invalidate();
      }
    };
    follow();
  }

  /** Extra styles for this editor only; they apply inside its shadow root. */
  addStyles(text: string): Unsubscribe {
    const s = document.createElement('style');
    s.textContent = text;
    this.styles.add(s);
    this.root?.shadowRoot?.append(s);
    return () => {
      this.styles.delete(s);
      s.remove();
    };
  }

  private styles = new Set<HTMLStyleElement>();
  /** Put something in a library source, now or as soon as the source exists. @internal */
  shelve(source: string, asset: AssetDefinition): Unsubscribe {
    const { asset: A } = this.engine;
    const add = (): void => A.addAssetToSource(source, asset);
    let off: Unsubscribe = () => {};
    // Sources fill themselves right after they appear, so step in behind that.
    if (A.findAllSources().includes(source)) {
      add();
    } else {
      off = A.onAssetSourceAdded((id) => {
        if (id === source) {
          off();
          off = () => {};
          queueMicrotask(add);
        }
      });
    }
    return () => {
      off();
      if (A.findAllSources().includes(source)) {
        A.removeAssetFromSource(source, asset.id);
      }
    };
  }

  /** Run one of the host's services. @internal */
  work(
    type: 'render' | 'media',
    input: Record<string, unknown>,
    label: string,
    signal?: AbortSignal,
    onProgress?: (value: number) => void,
  ): Promise<Result> {
    const job = this.services.run(type, input, { label, signal });
    const off = this.services.onChange(() => {
      if (job.progress !== undefined) {
        onProgress?.(job.progress);
      }
    });
    return job.done.finally(off);
  }

  /** An empty timeline with one page. */
  async createVideoScene(format: { width?: number; height?: number } = {}): Promise<Id> {
    return this.engine.scene.create('Free', {
      styled: true,
      page: { size: { width: format.width ?? 1920, height: format.height ?? 1080 } },
    });
  }

  /** A scene without a timeline. */
  async createDesignScene(format: { width?: number; height?: number } = {}): Promise<Id> {
    return this.engine.scene.createDesign({
      styled: true,
      page: {
        size: { width: format.width ?? 1080, height: format.height ?? 1080 },
        color: { r: 1, g: 1, b: 1, a: 1 },
      },
    });
  }

  load(source: string): Promise<Id> {
    return this.engine.scene.load(source);
  }

  loadFromString(scene: string): Promise<Id> {
    return this.engine.scene.loadFromString(scene);
  }

  loadFromURL(url: string): Promise<Id> {
    return this.engine.scene.loadFromURL(url);
  }

  loadFromArchiveURL(url: string): Promise<Id> {
    return this.engine.scene.loadFromArchiveURL(url);
  }

  createFromVideo(url: string): Promise<Id> {
    return this.engine.scene.createFromVideo(url);
  }

  createFromImage(url: string): Promise<Id> {
    return this.engine.scene.createFromImage(url);
  }

  save(): Promise<string> {
    return this.engine.scene.saveToString();
  }

  export(options: ExportOptions): Promise<{ blobs: Blob[]; options: ExportOptions }> {
    return this.utils.export(options);
  }

  setTranslations(definition: Record<string, Record<string, unknown>>): void {
    this.i18n.setTranslations(definition);
  }

  /** The built-in shapes, titles and upload buckets. No files are fetched. */
  async addDefaultAssetSources(): Promise<void> {
    if (this.stocked) {
      return;
    }
    this.stocked = true;
    for (const feature of this.product.features) {
      feature.stock?.(this);
    }
  }

  private stocked = false;
  /** The upload buckets, for hosts that call it separately. */
  async addDemoAssetSources(o: { withUploadAssetSources?: boolean } = {}): Promise<void> {
    if (o.withUploadAssetSources ?? true) {
      await this.actions.run('library.addUploadSources');
    }
  }

  getBaseURL(): string {
    return this.engine.getBaseURL();
  }

  async addPlugin(plugin: EditorPlugin | EnginePlugin): Promise<void> {
    if (this.plugins.has(plugin.name)) {
      await this.removePlugin(plugin.name);
    }
    await plugin.initialize({ cesdk: this, engine: this.engine } as never);
    this.plugins.set(plugin.name, plugin as EditorPlugin);
    this.invalidate();
  }

  async removePlugin(name: string): Promise<boolean> {
    await this.plugins.get(name)?.dispose?.({ cesdk: this, engine: this.engine });
    return this.plugins.delete(name);
  }

  getPlugins(): { name: string; version: string }[] {
    return [...this.plugins.values()].map(({ name, version }) => ({ name, version }));
  }

  refetchAssetSources(id?: string | string[]): void {
    for (const s of id === undefined ? this.engine.asset.findAllSources() : text(id)) {
      this.engine.asset.assetSourceContentsChanged(s);
    }
  }

  dispose(): void {
    this.voices.stop();
    cancelAnimationFrame(this.frame);
    for (const name of [...this.plugins.keys()]) {
      void this.removePlugin(name);
    }
    this.agent.stop();
    this.project.dispose();
    for (const j of this.providers.jobs) {
      j.cancel();
    }
    this.app?.unmount();
    for (const off of this.off) {
      off();
    }
    this.engine.dispose();
    if (this.root !== this.host) {
      this.root?.remove();
    } else {
      this.root.shadowRoot?.replaceChildren();
    }
  }
}
