import type { AgentConfiguration } from '../../ai/agent/agent';
import type { ProviderMap } from '../../ai/providers';
import type { ModelRegistry } from '../../ai/registry/registry';
import type { Connection } from '../../ai/services/cloud';
import type { OpenAIOptions } from '../../ai/services/openai';
import type { BrowserCutoutOptions } from '../../ai/vision/cutout';
import type { BrowserWhisperOptions } from '../../ai/speech/whisper';
import type { BrowserSpeechOptions } from '../../ai/speech/zonos';
import type { VoicesOptions } from '../../ai/voices/voices';
import type { Builder } from '../components/builder';
import type { Mixframe } from '../sdk';
import type { KeyPreset, OwnKeys } from '../state/keymap';
import type { Preset, Feature } from '../state/presets';
import type { ThemeSetting, Theme } from '../theme/theme';
import type { CreativeEngine } from '../../engine/creative-engine';
import type { ConnectionsOptions } from '../services/connections';
import type { Place, S3Options } from '../../storage/places';
import type { CompleteAssetResult, AssetDefinition } from '../../scene/api/asset';
import type { EngineConfiguration, EnginePlugin } from '../../scene/engine';
import type { Services } from '../../scene/services';
import type { ProjectOptions } from '../../storage/project';

export interface RenderContext<P = Record<string, unknown>> {
  builder: Builder;
  engine: CreativeEngine;
  editor: Mixframe;
  /** Same as `editor`. */
  cesdk: Mixframe;
  payload?: P;
  /** State that lives as long as this component is on screen. */
  state: <T>(id: string, initial?: T) => { value: T; setValue: (value: T) => void };
  /** State shared by every component. */
  global: <T>(id: string, initial?: T) => { value: T; setValue: (value: T) => void };
  renderOptimizedSmallViewport: boolean;
  experimental: { builder: Builder; global: RenderContext['global'] };
}

export type BuilderRenderFunction<P = any> = (context: RenderContext<P>) => void;

export type OrderComponent = { id: string; key?: string; children?: (string | OrderComponent)[] } & Record<
  string,
  unknown
>;

export type UIArea =
  | 'ly.img.dock'
  | 'ly.img.inspector.bar'
  | 'ly.img.canvas.menu'
  | 'ly.img.navigation.bar'
  | 'ly.img.canvas.bar'
  | 'ly.img.video.clip.menu'
  | 'ly.img.video.timeline.controls.bar';

export interface AreaOptions {
  in: UIArea;
  at?: string;
  when?: { editMode?: string };
}

export type Matcher =
  | 'first'
  | 'last'
  | number
  | string
  | Partial<OrderComponent>
  | ((component: OrderComponent, index: number) => boolean);

export type InsertLocation = 'before' | 'after' | 'replace' | 'asChild';

export interface InsertOptions extends AreaOptions {
  before?: Matcher;
  after?: Matcher;
  position?: 'start' | 'end' | number;
}

export interface PanelOptions {
  position?: PanelPosition;
  floating?: boolean;
  payload?: Record<string, unknown>;
  closableByUser?: boolean;
}

export type PanelPosition = 'left' | 'right' | 'bottom';

export interface Notification {
  type?: 'info' | 'warning' | 'error' | 'success' | 'loading';
  message: string;
  duration?: 'short' | 'medium' | 'long' | 'infinite' | number;
  onDismiss?: () => void;
  action?: { label: string; onClick: (context: { id: string }) => void };
}

export interface DialogAction {
  label: string;
  variant?: 'regular' | 'plain';
  color?: 'accent' | 'danger';
  onClick: (context: { id: string }) => void;
}

export interface Dialog {
  type?: 'regular' | 'success' | 'error' | 'info' | 'warning' | 'loading';
  size?: 'regular' | 'large';
  content: string | { title?: string; message: string | string[] };
  progress?: 'indeterminate' | number | { value: number; max: number };
  actions?: DialogAction | DialogAction[];
  cancel?: DialogAction;
  onClose?: () => void;
  clickOutsideToClose?: boolean;
}

export interface AssetLibraryEntry {
  id: string;
  sourceIds: string[] | ((context: object) => string[]);
  title?: string | ((o: { sourceId?: string }) => string | undefined);
  icon?: string;
  gridColumns?: number;
  gridItemHeight?: 'auto' | 'square';
  gridBackgroundType?: 'cover' | 'contain';
  isSearchable?: boolean;
  canAdd?: boolean | ((sourceId: string) => boolean);
  canRemove?: boolean | ((sourceId: string) => boolean);
  onAdd?: (sourceId: string) => void | Promise<void>;
  cardLabel?: (asset: CompleteAssetResult) => string | undefined;
}

/** What a slot gets. `data` describes the item for slots that repeat (a clip, a card, a track). */
export interface SlotContext {
  engine: CreativeEngine;
  editor: Mixframe;
  /** Same as `editor`. */
  cesdk: Mixframe;
  name: string;
  data: Record<string, any>;
}

/**
 * Content for a slot: either your own DOM (`mount`; it stays in the page's own light DOM, so your
 * stylesheets and framework work as usual) or a builder function drawn with the editor's controls.
 */
export interface SlotContent {
  mount?: (
    element: HTMLDivElement,
    context: SlotContext,
  ) => void | (() => void) | { update?: (context: SlotContext) => void; destroy?: () => void };
  render?: BuilderRenderFunction;
}

export type Upload = (
  file: File,
  onProgress: (progress: number) => void,
  context?: { sourceId?: string },
) => Promise<AssetDefinition>;

export interface Callbacks {
  onBack?: () => void;
  onClose?: () => void;
  onShare?: (scene: string) => void | Promise<void>;
  onSave?: (scene: string) => void | Promise<void>;
  onLoad?: () => Promise<string>;
  onExport?: 'download' | ((blobs: Blob[], options: ExportOptions) => void | Promise<void>);
  onUpload?: 'local' | ((file: File, onProgress: (n: number) => void) => Promise<AssetDefinition>);
}

export interface ExportOptions {
  mimeType?: string;
  targetWidth?: number;
  targetHeight?: number;
  framerate?: number;
  videoBitrate?: number;
  timeOffset?: number;
  duration?: number;
  time?: number;
  onProgress?: (rendered: number, encoded: number, total: number) => void;
  abortSignal?: AbortSignal;
  /** Return the file even when `exportTo` is set. */
  keep?: boolean;
  /** `device` renders here, `service` uses your `render`. Default: your service for video when there is one. */
  where?: 'device' | 'service';
}

/** Where an exported file goes. */
export interface ExportTarget {
  /** Takes `{ type: 'write', data, position }`, as the stream of a file handle does. */
  stream: WritableStream;
  /** Remove what was written, after a cancel or a failure. */
  discard?(): Promise<void> | void;
  /** Show the finished file, such as in Finder. */
  show?(): void;
}

export interface Configuration extends EngineConfiguration, Services {
  /** Asks where an export should go before it starts, and writes it there while it is made. Null means the person changed their mind. Without it, finished files are downloaded. */
  exportTo?(name: string, mimeType: string): Promise<ExportTarget | null>;
  /** Where people keep their projects, media included: `{ browser: true, folder: true, s3: { sign: '/api/s3' } }`. Each is offered only where it works. */
  places?: PlacesConfig;
  /** The screen to start from: recent projects, ready-made ones and the choice of interface. It shows when `places` is set or when this is; `false` turns it off. Don't create a scene yourself then. */
  launch?: boolean | LaunchOptions;
  /** Set by a suite of editors: the way back to its front page. @internal */
  suite?: { leave(): Promise<unknown> };
  /** Play footage that is hard to cut from light copies, made in the browser while nothing plays. Default true. With a `media` service, that makes them instead. Exports always use the originals. */
  lightCopies?: boolean;
  /** A name, or colors, font, corners and sizes: `{ mode: 'dark', accent: '#4f7cff', radius: 4 }`. */
  theme?: ThemeSetting;
  role?: string;
  locale?: string;
  i18n?: Record<string, Record<string, string>>;
  callbacks?: Callbacks;
  actions?: Record<string, (...args: any[]) => unknown>;
  ui?: {
    /** Themes to choose from in the View menu. Without any it offers Dark and Light. */
    themes?: {
      id: string;
      label: string;
      theme: Theme;
    }[];
    /** How much to show: `minimal`, `default` or `advanced`. Default `default`. */
    preset?: Preset;
    /** Single features on or off, on top of the preset: `{ shapes: false }`. */
    features?: Partial<Record<Feature, boolean>>;
    /** What the project list shows about each item, by field id. Default `['label']`. The name always shows. */
    fields?: string[];
    /** Open the inspector or the assistant from the start. Closed by default. */
    side?: Side;
    /** Which keys the editor listens to: a set, and changes to it. Default `premiere`. */
    shortcuts?: KeyPreset | { preset?: KeyPreset; own?: OwnKeys };
    /** Keep a person's keys and feature choices in this browser. Default true; turn it off when you save them yourself. */
    remember?: boolean;
    hide?: boolean;
    scale?: Scale;
    stylesheets?: string[];
    css?: string;
    title?: string;
  };
  /** Replacements and additions for parts of the interface; see `ui.setSlot`. */
  slots?: Record<string, SlotContent | NonNullable<SlotContent['mount']>>;
  /** Models, by type: `{ 'text-to-image': [{ id, run }], llm: { id, endpoint } }`. Add or remove more at any time through `editor.providers`. */
  providers?: ProviderMap;
  /** Services that answer requests shaped like OpenAI's: `'/api/ai'` for `openaiProxy`, or `{ baseURL, models: { speech: '…', image: '…' } }`. Several addresses can be used together. */
  openai?: string | OpenAIOptions | (string | OpenAIOptions)[];
  /** Models from OpenAI, Anthropic, Google Gemini, Hugging Face, OpenRouter or a LiteLLM of yours. Without `models` it uses the best of each. A key given here can be read by everyone who opens the page; `connections` lets people use their own. */
  cloud?: Connection | Connection[];
  /** Which models are offered first, for each service and purpose. Yours replace those in `models.json`, purpose by purpose; a function gets that list and returns another. */
  models?: ModelRegistry | ((ours: ModelRegistry) => ModelRegistry);
  /** People may connect those services with a key of their own, and choose the models. Project ▸ AI models. */
  connections?: boolean | ConnectionsOptions;
  /** `{ browser: true }` offers speech made on the person's own computer, where the computer can. */
  speech?: { browser?: boolean | BrowserSpeechOptions };
  /**
   * Writing down what is said, for captions. `browser` does it on the person's own computer, with Whisper.
   * `background` listens to everything in the project while nobody is waiting: `true` with whichever model is connected (downloading Whisper without asking), `'downloaded'` only when nothing has to be downloaded first.
   */
  transcription?: { browser?: boolean | BrowserWhisperOptions; background?: Background };
  /** Removing the background of pictures. `browser` does it on the person's own computer. Any connected `background-removal` model works as well. */
  cutout?: { browser?: boolean | BrowserCutoutOptions };
  /** The voices to choose from, and whether people may add their own. */
  voices?: VoicesOptions;
  /** How the assistant behaves. It shows once an `llm` provider is connected. */
  agent?: AgentConfiguration;
  /** Which project to open, and how to save it. Needs `projects`. */
  project?: ProjectOptions;
  plugins?: (EditorPlugin | EnginePlugin)[];
}

/** What the panel on the right shows. `null`: it is closed. */
/** The parts of the editor from top to bottom. The mixer is there once it is opened. */
export type Row = 'viewers' | 'timeline' | 'mixer';

export type Side = 'design' | 'assistant' | null;

export type Scale = 'normal' | 'large' | 'modern';

export interface EditorPluginContext {
  cesdk?: Mixframe;
  engine: CreativeEngine;
}

export interface EditorPlugin {
  name: string;
  version: string;
  initialize(context: EditorPluginContext): void | Promise<void>;
  dispose?(context: EditorPluginContext): void | Promise<void>;
}

export type Background =
  | boolean
  | 'downloaded'
  | {
      /** Which connected model to use. Default: the first. */
      provider?: string;
      /** Only what is on a timeline. Default: everything in the project. */
      used?: boolean;
      /** What is spoken, such as `en`. */
      language?: string;
    };

/** Something to start from or look at, built when it is chosen. */
export interface Starter {
  id: string;
  name: string;
  about?: string;
  thumbUri?: string;
  /** Gets an empty project with one page. */
  open(sdk: Mixframe): Promise<void> | void;
}
export interface LaunchOptions {
  /** Above the choices. */
  title?: string;
  /** Ready-made projects to open, such as a demo or your templates. Each opens as a new project. */
  starters?: Starter[];
  /** Offer a choice of interface. Default true. */
  interfaces?: boolean;
}
/** Which places to offer. Each shows only where it works. */
export interface PlacesConfig {
  /** Projects and media in this browser. */
  browser?: boolean | { label?: string; about?: string };
  /** A folder on the computer, in browsers that can write to one. */
  folder?: boolean | { label?: string; about?: string };
  /** A bucket, by way of your signing route. */
  s3?: S3Options;
  /** Places of your own. */
  own?: Place[];
}
