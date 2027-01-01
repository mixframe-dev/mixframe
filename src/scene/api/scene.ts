import { readdress, urisOf } from '../document/source-sets';
import type { MediaRuntime } from '../runtime';
import type { BlockAPI } from './block';
import { PLAIN } from '../document/serialize';
import { EngineError } from '../../core/errors';
import { learnShaders } from '../effects/shaders';
import type { Evaluator } from '../document/evaluator';
import type { Store } from '../document/store';
import type {
  Block,
  BlockEvent,
  Color,
  DesignBlockId,
  SceneMarker,
  SceneState,
  Unsubscribe,
} from '../document/types';

type Id = DesignBlockId;
const FORMAT = 'nle-scene';
const FORMAT_VERSION = 1;
export interface CreateSceneOptions {
  /** Sizes in pixels and the editor's own look, instead of points and plain values. */
  styled?: boolean;
  page?: { size?: number | { width: number; height: number }; color?: Color };
}

export class SceneAPI {
  constructor(
    private readonly store: Store,
    private readonly ev: Evaluator,
    private readonly block: BlockAPI,
    private readonly runtime: MediaRuntime,
  ) {}

  create(_layout?: string, options: CreateSceneOptions = {}): Id {
    this.store.replace({ blocks: {}, scene: null, variables: {}, markers: [] });
    const scene = this.store.create('scene');
    if (!options.styled) {
      for (const [k, v] of Object.entries(PLAIN.scene ?? {})) {
        this.store.setProp(scene, k, v);
      }
    }
    this.store.patchState({ scene });
    if (options.page) {
      const size = options.page.size ?? { width: 1920, height: 1080 };
      const { width, height } = typeof size === 'number' ? { width: size, height: size } : size;
      const page = this.store.create('page');
      this.block.setSize(page, width, height);
      const c = options.page.color ?? { r: 0, g: 0, b: 0, a: 1 };
      this.block.setFillSolidColor(page, c.r, c.g, c.b, c.a);
      this.block.appendChild(scene, page);
    }
    this.settle();
    return scene;
  }

  /** An empty scene without a timeline: a picture, or several pages. */
  createDesign(options: CreateSceneOptions = {}): Id {
    const scene = this.create('Free', options);
    this.store.setProp(scene, 'scene/mode', 'Design');
    this.settle();
    return scene;
  }

  /** An empty scene for video work, optionally with a page. */
  createVideo(options: CreateSceneOptions = {}): Id {
    return this.create('Free', options);
  }

  private settle(): void {
    this.store.flush();
    this.store.clearHistory();
    this.store.emit('active');
  }

  async createFromVideo(url: string): Promise<Id> {
    const info = await this.runtime.probe(url);
    const scene = this.create('Free', { page: { size: { width: info.width, height: info.height } } });
    const page = this.getPages()[0]!;
    const track = this.block.create('track', true);
    this.block.appendChild(page, track);
    await this.block.addVideo(url, info.width, info.height, { parent: track });
    this.settle();
    return scene;
  }

  async createFromImage(url: string): Promise<Id> {
    const size = await this.runtime.imageSize(url);
    const scene = this.create('Free', { page: { size } });
    await this.block.addImage(url);
    this.settle();
    return scene;
  }

  /** A picture as a scene without a timeline: the page gets its size. */
  async createDesignFromImage(url: string): Promise<Id> {
    const size = await this.runtime.imageSize(url);
    const scene = this.createDesign({ page: { size, color: { r: 1, g: 1, b: 1, a: 0 } } });
    await this.block.addImage(url);
    this.settle();
    return scene;
  }

  get(): Id | null {
    return this.store.state.scene;
  }

  getMode(): string {
    return this.block.getEnum(this.need(), 'scene/mode');
  }

  private need(): Id {
    const s = this.get();
    if (s === null) {
      throw new EngineError('There is no scene');
    }
    return s;
  }

  getPages(): Id[] {
    return this.get() === null
      ? []
      : this.block.getChildren(this.need()).filter((c) => this.store.get(c).type === 'page');
  }

  private current: Id | null = null;
  getCurrentPage(): Id | null {
    const pages = this.getPages();
    return this.current !== null && pages.includes(this.current) ? this.current : (pages[0] ?? null);
  }

  setCurrentPages(pages: Id[]): void {
    this.current = pages[0] ?? null;
    this.store.emit('active');
  }

  // --- saving and loading ---
  async saveToString(): Promise<string> {
    const { blocks, scene, variables, markers } = this.store.state;
    if (scene === null) {
      throw new EngineError('There is no scene');
    }
    const keep = new Set(this.reachable(scene));
    // Originals that are off the timeline go along when something that is saved follows them, also through another original.
    for (let more = true; more;) {
      more = false;
      const followed = new Set([...keep].map((id) => blocks[id]!.meta['nle/instance']));
      for (const b of Object.values(blocks)) {
        if (!keep.has(b.id) && b.meta['nle/component'] && followed.has(b.meta['nle/component'])) {
          this.reachable(b.id).forEach((id) => keep.add(id));
          more = true;
        }
      }
    }
    return JSON.stringify({
      format: FORMAT,
      version: FORMAT_VERSION,
      scene,
      variables,
      markers,
      blocks: Object.values(blocks)
        .filter((b) => keep.has(b.id))
        .map(compact),
    });
  }

  private reachable(id: Id): Id[] {
    const b = this.store.get(id);
    return [
      id,
      ...[
        b.fill,
        b.strokeFill ?? null,
        b.shape,
        b.blur,
        b.inAnimation,
        b.loopAnimation,
        b.outAnimation,
        b.transition,
        b.headTransition,
        b.tailTransition,
        ...b.effects,
        ...b.modifiers,
        ...b.children,
      ]
        .filter((x): x is Id => x !== null)
        .flatMap((c) => this.reachable(c)),
    ];
  }

  /** Like `saveToString`, with every media file embedded, so the result is self-contained. */
  async saveToArchive(): Promise<Blob> {
    const text = await this.saveToString();
    const data = JSON.parse(text) as { blocks: Partial<Block>[]; files?: Record<string, string> };
    data.files = await embed(data.blocks);
    return new Blob([JSON.stringify(data)], { type: 'application/json' });
  }

  async loadFromString(content: string): Promise<Id> {
    const next = await this.parse(content);
    this.store.replace(next);
    this.separateTracks();
    return next.scene!;
  }

  /** Older files could mix picture and sound on a track. */
  private separateTracks(): void {
    for (const t of this.store.all().filter((b) => b.type === 'track' && b.parent !== null)) {
      const sound = t.children.filter((c) => this.store.state.blocks[c]?.type === 'audio');
      if (!sound.length || sound.length === t.children.length) {
        continue;
      }
      const starts = sound.map((c) => this.ev.start(c));
      const track = this.block.create('track', true);
      this.block.setBool(track, 'track/automaticallyManageBlockOffsets', false);
      this.block.appendChild(t.parent!, track);
      sound.forEach((c, i) => {
        this.store.patch(t.id, { children: this.store.get(t.id).children.filter((x) => x !== c) });
        this.store.patch(c, { parent: null });
        this.block.appendChild(track, c);
        this.block.setTimeOffset(c, starts[i]!);
      });
      this.store.clearHistory();
    }
  }

  /** @internal */
  async parse(content: string): Promise<SceneState> {
    let data: {
      format?: string;
      version?: number;
      scene: Id;
      variables: SceneState['variables'];
      markers: SceneMarker[];
      blocks: (Partial<Block> & { id: Id })[];
      files?: Record<string, string>;
    };
    try {
      data = JSON.parse(content);
    } catch {
      throw new EngineError('This is not a scene file');
    }
    if (data.format !== FORMAT || !Array.isArray(data.blocks)) {
      throw new EngineError('This is not a scene file');
    }
    if ((data.version ?? 0) > FORMAT_VERSION) {
      throw new EngineError('This scene was saved by a newer version');
    }
    const urls = new Map(
      await Promise.all(
        Object.entries(data.files ?? {}).map(
          async ([uri, d]) => [uri, URL.createObjectURL(await (await fetch(d)).blob())] as const,
        ),
      ),
    );
    const blocks: SceneState['blocks'] = {};
    for (const b of data.blocks) {
      const props = { ...b.props };
      if (urls.size) {
        for (const [k, v] of Object.entries(props)) {
          props[k] = readdress(k, v, (u) => urls.get(u) ?? u);
        }
      }
      blocks[b.id] = { ...BLANK, ...b, props } as Block;
    }
    learnShaders(Object.values(blocks));
    if (!blocks[data.scene]) {
      throw new EngineError('This scene file is damaged');
    }
    for (const b of Object.values(blocks)) {
      for (const ref of [b.parent, b.fill, b.shape, ...b.children, ...b.effects]) {
        if (ref !== null && !blocks[ref]) {
          throw new EngineError('This scene file is damaged');
        }
      }
    }
    return { blocks, scene: data.scene, variables: data.variables ?? {}, markers: data.markers ?? [] };
  }

  async loadFromURL(url: string): Promise<Id> {
    const response = await fetch(url);
    if (!response.ok) {
      throw new EngineError(`Could not load the scene (${response.status})`);
    }
    return this.loadFromString(await response.text());
  }

  // --- templates ---
  private async fetched(url: string): Promise<string> {
    const r = await fetch(url);
    if (!r.ok) {
      throw new EngineError(`Could not load the template (${r.status})`);
    }
    return r.text();
  }

  /** @internal */
  templates!: () => {
    apply(content: string): Promise<void>;
    insert(content: string, at?: number): Promise<Id>;
    addPage(content: string, index?: number): Promise<Id>;
  };

  /** Replace the content with a template's, keeping this scene's frame size. */
  async applyTemplateFromString(content: string): Promise<Id> {
    await this.templates().apply(content);
    return this.get()!;
  }

  async applyTemplateFromURL(url: string): Promise<Id> {
    return this.applyTemplateFromString(await this.fetched(url));
  }

  /** Bring another scene's timeline into this one: at a time as one clip, or as a sequence of its own at an index. */
  mergeSceneFromString(content: string, options: { time?: number; index?: number } = {}): Promise<Id> {
    return options.index !== undefined
      ? this.templates().addPage(content, options.index)
      : this.templates().insert(content, options.time);
  }

  async mergeSceneFromURL(url: string, options: { time?: number; index?: number } = {}): Promise<Id> {
    return this.mergeSceneFromString(await this.fetched(url), options);
  }

  insertPageTemplateFromString(content: string, index?: number): Promise<Id> {
    return this.templates().addPage(content, index);
  }

  async insertPageTemplateFromURL(url: string, index?: number): Promise<Id> {
    return this.insertPageTemplateFromString(await this.fetched(url), index);
  }

  loadFromArchiveURL(url: string): Promise<Id> {
    return this.loadFromURL(url);
  }

  load(source: string | URL): Promise<Id> {
    const s = String(source);
    return s.trimStart().startsWith('{') ? this.loadFromString(s) : this.loadFromURL(s);
  }

  // --- markers ---
  /** Of the open sequence, or of another. */
  getMarkers(page: Id | null = this.getCurrentPage()): SceneMarker[] {
    return this.mine(page).map(({ page: _, ...m }) => m);
  }

  addMarker(name: string, time: number, duration?: number): void {
    this.setMarkers([...this.getMarkers(), { name, time, ...(duration ? { duration } : {}) }]);
  }

  removeMarker(index: number): void {
    this.setMarkers(this.getMarkers().filter((_, i) => i !== index));
  }

  /** Replace a sequence's markers, leaving the others alone. */
  setMarkers(markers: readonly SceneMarker[], page: Id | null = this.getCurrentPage()): void {
    const own = new Set(this.mine(page));
    this.store.patchState({
      markers: [
        ...this.store.state.markers.filter((m) => !own.has(m)),
        ...markers.map((m) => ({ ...m, ...(page === null ? {} : { page }) })),
      ].sort((a, b) => a.time - b.time),
    });
  }

  /** Older files say nothing about sequences: their markers are the main one's. */
  private mine(page: Id | null): SceneMarker[] {
    const main = this.getPages()[0];
    return this.store.state.markers.filter((m) => (m.page ?? main) === page);
  }

  // --- zoom: 1 shows one page pixel per CSS pixel, 0 fits the page ---
  private zoom = 0;
  setZoomLevel(level = 1): void {
    this.zoom = Math.min(8, Math.max(0.05, level));
    this.store.emit('zoom');
  }

  getZoomLevel(): number {
    return this.zoom || this.fitted;
  }

  /** @internal */
  fitted = 1;
  /** @internal */
  get isFitted(): boolean {
    return this.zoom === 0;
  }

  async zoomToBlock(_id: Id): Promise<void> {
    this.zoom = 0;
    this.store.emit('zoom');
  }

  onZoomLevelChanged = (callback: () => void): Unsubscribe => this.store.on('zoom', () => callback());
  onActiveChanged = (callback: () => void): Unsubscribe => this.store.on('active', () => callback());
  setPlaying(play: boolean): void {
    const p = this.getCurrentPage();
    if (p !== null) {
      this.runtime.setPlaying(p, play);
    }
  }

  getDesignUnit(): string {
    return this.block.getEnum(this.need(), 'scene/designUnit');
  }

  /** @internal */
  get evaluator(): Evaluator {
    return this.ev;
  }
}

/** @internal */
export const BLANK: Omit<Block, 'id' | 'uuid' | 'type'> = {
  kind: '',
  name: '',
  parent: null,
  children: [],
  props: {},
  keyframes: {},
  meta: {},
  scopes: {},
  fill: null,
  shape: null,
  blur: null,
  effects: [],
  modifiers: [],
  inAnimation: null,
  loopAnimation: null,
  outAnimation: null,
  transition: null,
  headTransition: null,
  tailTransition: null,
  matte: null,
  transformParent: null,
};
/** @internal */
export function compact(b: Block): Partial<Block> {
  // Always in the same order, so an unchanged scene saves to the same text.
  const order = ['id', 'uuid', 'type', ...Object.keys(BLANK)];
  const rank = (k: string): number => {
    const i = order.indexOf(k);
    return i < 0 ? order.length : i;
  };
  return Object.fromEntries(
    Object.entries(b)
      .sort(([a], [z]) => rank(a) - rank(z))
      .filter(([k, v]) => {
        const blank = (BLANK as unknown as Record<string, unknown>)[k];
        return blank === undefined || JSON.stringify(v) !== JSON.stringify(blank);
      }),
  ) as Partial<Block>;
}
const toDataURL = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/** Every media file of some blocks, as data addresses. @internal */
export async function embed(
  blocks: Partial<Block>[],
  address: (uri: string) => string = (u) => u,
): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const b of blocks) {
    for (const [key, value] of Object.entries(b.props ?? {})) {
      for (const uri of urisOf(key, value)) {
        if (!(uri in files)) {
          files[uri] = await toDataURL(await (await fetch(address(uri))).blob());
        }
      }
    }
  }
  return files;
}
export class EventAPI {
  constructor(private readonly store: Store) {}
  /** Watch blocks; an empty list watches all of them. Events arrive together, once per microtask. */
  subscribe = (blocks: Id[], callback: (events: BlockEvent[]) => void): Unsubscribe =>
    this.store.onBlocks(blocks, callback);
}

export type SettingValue = boolean | number | string | Color;
const SETTINGS: Record<string, SettingValue> = {
  'timeline/snap': true,
  'timeline/snapDistance': 8,
  'timeline/rippleAll': true,
  'timeline/separateAudio': true,
  'timeline/keepPitch': true,
  'canvas/snap': true,
  'features/videoExport': true,
  'page/dimOutOfPageAreas': true,
  'mouse/enableZoom': true,
  basePath: '',
};

import { SCOPES } from '../document/locks';
export class EditorAPI {
  private settings: Record<string, SettingValue> = { ...SETTINGS };
  private mode = 'Transform';
  private role = 'Creator';
  private globalScopes: Record<string, 'Allow' | 'Deny' | 'Defer'> = {};
  private resolver: ((uri: string, fallback: (uri: string) => string) => string) | null = null;
  constructor(private readonly store: Store) {}

  addUndoStep(): void {
    this.store.addUndoStep();
  }

  undo(): void {
    this.store.undo();
  }

  redo(): void {
    this.store.redo();
  }

  canUndo(): boolean {
    return this.store.canUndo;
  }

  canRedo(): boolean {
    return this.store.canRedo;
  }

  onHistoryUpdated = (callback: () => void): Unsubscribe => this.store.on('history', () => callback());
  onHistoryUpdatedWithKind = (callback: (kind: string) => void): Unsubscribe =>
    this.store.on('history', (k) => callback(k as string));

  onStateChanged = (callback: () => void): Unsubscribe => this.store.on('state', () => callback());
  setEditMode(mode: string): void {
    this.mode = mode;
    this.store.emit('state');
  }

  getEditMode(): string {
    return this.mode;
  }

  onSettingsChanged = (callback: () => void): Unsubscribe => this.store.on('settings', () => callback());
  setSetting(key: string, value: SettingValue): void {
    this.settings[key] = value;
    this.store.emit('settings');
  }

  getSetting<T extends SettingValue = SettingValue>(key: string): T {
    const v = this.settings[key];
    if (v === undefined) {
      throw new EngineError(`Unknown setting "${key}"`);
    }
    return v as T;
  }

  findAllSettings(): string[] {
    return Object.keys(this.settings);
  }

  setSettingBool(key: string, v: boolean): void {
    this.setSetting(key, v);
  }

  getSettingBool(key: string): boolean {
    return this.getSetting(key);
  }

  setSettingFloat(key: string, v: number): void {
    this.setSetting(key, v);
  }

  getSettingFloat(key: string): number {
    return this.getSetting(key);
  }

  setSettingString(key: string, v: string): void {
    this.setSetting(key, v);
  }

  getSettingString(key: string): string {
    return this.getSetting(key);
  }

  /** 'Creator' may change everything, 'Adopter' what a template leaves open, 'Viewer' nothing. */
  setRole(role: string): void {
    if (!['Creator', 'Adopter', 'Viewer', 'Presenter'].includes(role)) {
      throw new EngineError('A role is Creator, Adopter or Viewer');
    }
    this.store.addUndoStep();
    this.role = role === 'Presenter' ? 'Viewer' : role;
    for (const f of [...this.watchers]) {
      f(this.role);
    }
    this.store.emit('state');
  }

  private watchers = new Set<(role: string) => void>();
  onRoleChanged = (callback: (role: string) => void): Unsubscribe => {
    this.watchers.add(callback);
    return () => void this.watchers.delete(callback);
  };

  /** Do something as the creator, such as preparing a template for whoever is editing. */
  asCreator<T>(run: () => T): T {
    const was = this.role;
    this.store.addUndoStep();
    this.role = 'Creator';
    const back = (): void => {
      this.store.addUndoStep();
      this.role = was;
    };
    try {
      const r = run();
      if (r instanceof Promise) {
        return r.finally(back) as T;
      }
      back();
      return r;
    } catch (e) {
      back();
      throw e;
    }
  }

  findAllScopes(): string[] {
    return [...SCOPES];
  }

  /** What was set, if anything. @internal */
  ownScope(scope: string): 'Allow' | 'Deny' | 'Defer' | undefined {
    return this.globalScopes[scope];
  }

  /** @internal */
  hasOwnScopes(): boolean {
    return Object.values(this.globalScopes).some((v) => v !== 'Allow');
  }

  getRole(): string {
    return this.role;
  }

  setGlobalScope(scope: string, value: 'Allow' | 'Deny' | 'Defer'): void {
    this.globalScopes[scope] = value;
    this.store.emit('state');
  }

  getGlobalScope(scope: string): 'Allow' | 'Deny' | 'Defer' {
    return this.globalScopes[scope] ?? 'Defer';
  }

  /** Rewrite media addresses just before they are fetched, for example to sign them. */
  setURIResolver(resolver: ((uri: string, fallback: (uri: string) => string) => string) | null): void {
    this.resolver = resolver;
  }

  /** @internal */
  declare bufferURL?: (uri: string) => string;
  defaultURIResolver(uri: string): string {
    if (uri.startsWith('buffer:') && this.bufferURL) {
      return this.bufferURL(uri);
    }
    const base = this.settings.basePath as string;
    return base && !/^[a-z][a-z0-9+.-]*:|^\//i.test(uri) ? base.replace(/\/?$/, '/') + uri : uri;
  }

  getAbsoluteURI(uri: string): string {
    return this.resolver
      ? this.resolver(uri, (u) => this.defaultURIResolver(u))
      : this.defaultURIResolver(uri);
  }

  async getMimeType(uri: string): Promise<string> {
    return (await (await fetch(this.getAbsoluteURI(uri))).blob()).type;
  }
}
