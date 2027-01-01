import { EngineError } from '../../core/errors';
import type {
  Scale,
  OrderComponent,
  PanelOptions,
  Notification,
  Dialog,
  AssetLibraryEntry,
  BuilderRenderFunction,
  SlotContent,
  Row,
  Side,
  PanelPosition,
  AreaOptions,
  Matcher,
  InsertOptions,
  InsertLocation,
} from './types';
import {
  type Feature,
  type Preset,
  FEATURES,
  inPreset,
  labelOfFeature,
  levelOf,
  partShows,
} from '../state/presets';
import { ICONS } from '../theme/icons';
import { type ThemeName, type Theme, variablesOf, type ThemeSetting, readTheme } from '../theme/theme';
import type { Unsubscribe } from '../../scene/document/types';
import { reactive, shallowReactive, markRaw } from 'vue';

export const text = (label: string | string[] | undefined): string[] =>
  label === undefined ? [] : Array.isArray(label) ? label : [label];

export const glob = (pattern: string): RegExp =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);

/** Features by who they are for once a template is being filled in. */
export const OPEN_TO_ALL = new Set<Feature>([
  'undo',
  'title',
  'export',
  'preview',
  'timelineZoom',
  'zoom',
  'theme',
  'inspector',
  'meters',
  'loop',
  'shortcutEditor',
]);

export const PER_CLIP = new Set<Feature>([
  'transform',
  'speed',
  'fades',
  'replace',
  'crop',
  'styling',
  'color',
  'text',
  'effects',
  'animations',
  'soundTools',
  'ducking',
]);

export const MAKER_ONLY = new Set<Feature>([
  'templateTools',
  'variables',
  'frameSize',
  'sequences',
  'otherEditors',
]);

/** Numbers for notifications and dialogs. */
let serial = 0;

export class UserInterfaceAPI {
  /** @internal */
  readonly model = reactive({
    theme: 'dark' as ThemeName,
    look: {} as Theme,
    preset: 'default' as Preset,
    features: {} as Partial<Record<Feature, boolean>>,
    /** Picked by the person at the screen, in Advanced. */
    chosen: {} as Partial<Record<Feature, boolean>>,
    /** Narrower than 720 pixels: panels become sheets and the dock moves to the bottom. */
    phone: false,
    scale: 'normal' as Scale,
    view: 'default',
    orders: {} as Record<string, OrderComponent[]>,
    panels: {} as Record<string, PanelOptions & { open: boolean; order: number }>,
    notifications: [] as (Notification & { id: string })[],
    dialogs: [] as (Dialog & { id: string })[],
    entries: [] as AssetLibraryEntry[],
    globals: {} as Record<string, unknown>,
    barPosition: { nav: 'top', inspector: 'top' } as Record<string, 'top' | 'bottom'>,
  });

  /** @internal */
  readonly components = new Map<string, BuilderRenderFunction>();
  /** @internal */
  readonly panelRenderers = new Map<string, BuilderRenderFunction>();
  /** @internal */
  readonly mounts = new Map<string, (element: HTMLDivElement) => (() => void) | void>();
  /** @internal */
  readonly icons = reactive<Record<string, string>>({ ...ICONS });
  /** @internal */
  readonly slots = shallowReactive(new Map<string, SlotContent>());
  private globalListeners = new Map<string, Set<(v: any) => void>>();
  private media: MediaQueryList | null = null;
  constructor(
    private readonly invalidate: () => void,
    /** The switches this kind of editor has, when that is not all of them. */
    private readonly switches?: Partial<Record<Feature, number>>,
  ) {}

  private exists(feature: Feature): boolean {
    return !this.switches || feature in this.switches;
  }

  // What is shown
  /** Start from `minimal`, `default` or `advanced`. Features you turned on or off yourself stay that way. */
  setPreset(preset: Preset): void {
    this.model.preset = preset;
    this.settle();
  }

  getPreset(): Preset {
    return this.model.preset;
  }

  /** Turn parts of the interface on or off, whatever the preset. `null` goes back to what the preset says. */
  /** Fold a row away to a bar, or open it again. One always stays open. It shows while the mixer is open, so that there are three. */
  foldRow(row: Row, on = !this.getGlobalStateValue<Row[]>('nle.rows.folded', []).includes(row)): void {
    const now = this.getGlobalStateValue<Row[]>('nle.rows.folded', []).filter((r) => r !== row);
    const next = on ? [...now, row] : now;
    // The one folded longest ago makes room for the last one.
    this.setGlobalStateValue('nle.rows.folded', next.length > 2 ? next.slice(1) : next);
  }

  setFeatures(features: Partial<Record<Feature, boolean | null>>): void {
    for (const [f, on] of Object.entries(features) as [Feature, boolean | null][]) {
      if (!FEATURES.includes(f)) {
        throw new EngineError(`There is no feature called "${f}". There are: ${FEATURES.join(', ')}`);
      }
      if (on === null) {
        delete this.model.features[f];
      } else {
        this.model.features[f] = on;
      }
    }
    this.settle();
  }

  setFeature(feature: Feature, on: boolean | null): void {
    this.setFeatures({ [feature]: on });
  }

  hasFeature(feature: Feature): boolean {
    if (!this.exists(feature) || this.withheld(feature)) {
      return false;
    }
    const set = this.model.features[feature];
    return set === false
      ? false
      : ((this.level === 2 ? this.model.chosen[feature] : undefined) ??
          set ??
          inPreset(feature, this.model.preset, this.switches));
  }

  /** What the feature list does: the person's own choices, for Advanced only. They can't bring back what you turned off. `null` clears them. */
  choose(features: Partial<Record<Feature, boolean>> | null): void {
    if (features === null) {
      this.model.chosen = {};
    } else {
      Object.assign(this.model.chosen, features);
    }
    for (const f of [...this.choiceListeners]) {
      f({ ...this.model.chosen });
    }
    this.settle();
  }

  canChoose(feature: Feature): boolean {
    return (
      this.model.features[feature] !== false && feature !== 'presetSwitch' && feature !== 'featureChooser'
    );
  }

  private choiceListeners = new Set<(chosen: Partial<Record<Feature, boolean>>) => void>();
  /** Runs when someone picks features in the list, to save it with their account. Hand it back with `choose`. */
  onChoose(fn: (chosen: Partial<Record<Feature, boolean>>) => void): () => void {
    this.choiceListeners.add(fn);
    return () => void this.choiceListeners.delete(fn);
  }

  listFeatures(): { id: Feature; label: string; on: boolean }[] {
    return FEATURES.filter((id) => this.exists(id)).map((id) => ({
      id,
      label: labelOfFeature(id),
      on: this.hasFeature(id),
    }));
  }

  /** 0 to 2, simplest first. @internal */
  get level(): 0 | 1 | 2 {
    return levelOf(this.model.preset);
  }

  /** Opens the settings of what is selected in a mode without an inspector. @internal */
  settingsElsewhere: ((tab: string, section?: string) => void) | null = null;
  /** Whether a section of the inspector starts open, when the editor decides that by what is selected. @internal */
  startsOpen: (section: string) => boolean | undefined = () => undefined;
  /** What the person's role leaves out. @internal */
  withheld: (f: Feature) => boolean = () => false;
  /** @internal */
  shows(id: string, key?: unknown): boolean {
    return partShows(id, key, this.level, (f) => this.hasFeature(f));
  }

  /** Sections of the panel for the selected clip. @internal */
  clipTabs: () => { id: string; label: string; icon: string }[] = () => [];
  /** Without tabs there is only the main sequence. @internal */
  toMain: () => void = () => {};
  /** Nothing hidden may stay switched on. */
  private settle(): void {
    if (!this.hasFeature('trimTools')) {
      this.setGlobalStateValue('nle.tool', 'select');
    }
    if (!this.hasFeature('sourceMonitor')) {
      this.setGlobalStateValue('nle.source', null);
    }
    const side = this.getGlobalStateValue<Side>('nle.side', null);
    if (side !== null && !this.hasFeature(side === 'design' ? 'inspector' : 'assistant')) {
      this.setGlobalStateValue('nle.side', null);
    }
    if (!this.hasFeature('effectControls')) {
      this.setGlobalStateValue('nle.effects', false);
      if (this.getGlobalStateValue<string>('nle.source.tab', '') === 'effects') {
        this.setGlobalStateValue('nle.source.tab', 'picture');
      }
    }
    if (!this.hasFeature('recordControls')) {
      this.setGlobalStateValue('nle.quality', 1);
    }
    if (!this.hasFeature('sequences')) {
      this.toMain();
    }
    if (!this.hasFeature('mixer')) {
      this.setGlobalStateValue('nle.mixer', false);
    }
    if (!this.hasFeature('peaks')) {
      this.setGlobalStateValue('nle.peaks', []);
    }
    if (!this.hasFeature('featureChooser')) {
      this.closePanel('nle.panel.features');
    }
    const lib = this.model.panels['ly.img.panel.assetLibrary'];
    const key = lib?.payload?.key as string | undefined;
    if (
      lib?.open &&
      key &&
      !this.shows(key === 'looks' ? 'nle.dock.looks' : 'ly.img.assetLibrary.dock', key)
    ) {
      lib.open = false;
    }
    for (const [id, f] of [
      ['nle.panel.generate', 'generate'],
      ['nle.panel.mixer', 'mixer'],
      ['nle.panel.scopes', 'scopes'],
      ['nle.panel.media', 'mediaFiles'],
      ['nle.panel.handoff', 'otherEditors'],
    ] as const) {
      if (!this.hasFeature(f)) {
        this.closePanel(id);
      }
    }
    this.invalidate();
  }

  // Appearance
  getTheme(): ThemeName {
    return this.model.theme;
  }

  /** The colors, font and sizes that were set. */
  getThemeTokens(): Theme {
    return structuredClone(this.model.look);
  }

  /** @internal */
  get themeVariables(): Record<string, string> {
    return variablesOf(this.model.look, this.model.theme.startsWith('light'));
  }

  /** Change the look at any time: a name for light or dark, which keeps your colors, or an object with new ones. */
  setTheme = (setting: ThemeSetting): void => {
    const next = readTheme(setting);
    const named = Object.keys(next).every((k) => k === 'mode');
    const theme = next.mode ?? (this.media ? 'system' : this.model.theme);
    if (!named || typeof (typeof setting === 'function' ? next : setting) === 'object') {
      this.model.look = next;
    }
    if (this.media) {
      this.media.onchange = null;
      this.media = null;
    }
    if (theme === 'system') {
      this.media = matchMedia('(prefers-color-scheme: dark)');
      const apply = (): void => {
        this.model.theme = this.media!.matches ? 'dark' : 'light';
      };
      this.media.onchange = apply;
      apply();
    } else {
      this.model.theme = theme;
    }
    this.invalidate();
  };

  getScale(): Scale {
    return this.model.scale;
  }

  setScale = (scale: Scale | ((context: { containerWidth: number; isTouch: boolean }) => Scale)): void => {
    this.model.scale =
      typeof scale === 'function'
        ? scale({ containerWidth: innerWidth, isTouch: matchMedia('(pointer: coarse)').matches })
        : scale;
  };

  getView(): string {
    return this.model.view;
  }

  setView = (view: string): void => {
    this.model.view = view;
  };

  /** Add icons from an SVG sprite of `<symbol id="…">` elements; refer to them by symbol id. */
  addIconSet(_id: string, sprite: string): void {
    const doc = new DOMParser().parseFromString(sprite, 'image/svg+xml');
    for (const s of doc.querySelectorAll('symbol[id]')) {
      this.icons[s.id] = `<svg viewBox="${s.getAttribute('viewBox') ?? '0 0 24 24'}">${s.innerHTML}</svg>`;
    }
  }

  // Panels
  registerPanel<P = Record<string, unknown>>(id: string, render: BuilderRenderFunction<P>): void {
    this.panelRenderers.set(id, render);
    this.invalidate();
  }

  /** A panel drawn by your own code or framework into a plain element. Return a cleanup function. */
  unstable_registerCustomPanel(id: string, mount: (element: HTMLDivElement) => (() => void) | void): void {
    this.mounts.set(id, mount);
    this.invalidate();
  }

  openPanel(id: string, options: PanelOptions = {}): void {
    if (!this.panelRenderers.has(id) && !this.mounts.has(id)) {
      throw new EngineError(`No panel is registered as "${id}"`);
    }
    const previous = this.model.panels[id];
    const position = options.position ?? previous?.position ?? 'left';
    for (const [other, p] of Object.entries(this.model.panels)) {
      if (other !== id && p.open && (p.position ?? 'left') === position && !p.floating && !options.floating) {
        p.open = false;
      }
    }
    this.model.panels[id] = { ...previous, ...options, position, open: true, order: ++serial };
  }

  closePanel(id: string): void {
    const match = glob(id);
    for (const [k, p] of Object.entries(this.model.panels)) {
      if (match.test(k)) {
        p.open = false;
      }
    }
  }

  isPanelOpen(id: string, options: PanelOptions = {}): boolean {
    const p = this.model.panels[id];
    return (
      !!p?.open &&
      (options.position === undefined || p.position === options.position) &&
      (options.floating === undefined || !!p.floating === options.floating) &&
      Object.entries(options.payload ?? {}).every(([k, v]) => p.payload?.[k] === v)
    );
  }

  findAllPanels(options: { open?: boolean; position?: PanelPosition; floating?: boolean } = {}): string[] {
    return [...new Set([...this.panelRenderers.keys(), ...this.mounts.keys()])].filter(
      (id) =>
        (options.open === undefined || !!this.model.panels[id]?.open === options.open) &&
        (options.position === undefined || this.getPanelPosition(id) === options.position) &&
        (options.floating === undefined || this.getPanelFloating(id) === options.floating),
    );
  }

  private panel(id: string): PanelOptions & { open: boolean; order: number } {
    return (this.model.panels[id] ??= { open: false, order: 0, position: 'left' });
  }

  setPanelPosition(id: string, position: PanelPosition | (() => PanelPosition)): void {
    this.panel(id).position = typeof position === 'function' ? position() : position;
  }

  getPanelPosition(id: string): PanelPosition {
    return this.model.panels[id]?.position ?? 'left';
  }

  setPanelFloating(id: string, floating: boolean | (() => boolean)): void {
    this.panel(id).floating = typeof floating === 'function' ? floating() : floating;
  }

  getPanelFloating(id: string): boolean {
    return !!this.model.panels[id]?.floating;
  }

  /**
   * Replace any part of the interface, or add to it with `name:before` and `name:after`. Accepts the
   * region names in the README and the id of every registered component. Returns a function that undoes it.
   */
  setSlot(name: string, content: SlotContent | SlotContent['mount'] | null): Unsubscribe {
    const mine: SlotContent | undefined = content
      ? markRaw(typeof content === 'function' ? { mount: content } : { ...content })
      : undefined;
    if (mine) {
      this.slots.set(name, mine);
    } else {
      this.slots.delete(name);
    }
    return () => {
      if (this.slots.get(name) === mine) {
        this.slots.delete(name);
      }
    };
  }

  getSlots(): string[] {
    return [...this.slots.keys()];
  }

  // Components and their order
  registerComponent<P = Record<string, unknown>>(
    ids: string | string[],
    render: BuilderRenderFunction<P>,
  ): void {
    for (const id of text(ids)) {
      this.components.set(id, render);
    }
    this.invalidate();
  }

  private slot(o: AreaOptions): string {
    return `${o.in}|${o.at ?? (o.in === 'ly.img.canvas.bar' ? 'bottom' : '')}`;
  }

  private spec(c: string | OrderComponent): OrderComponent {
    return typeof c === 'string' ? { id: c } : { ...c };
  }

  setComponentOrder(options: AreaOptions, order: (string | OrderComponent)[]): void {
    this.model.orders[`${this.slot(options)}|${options.when?.editMode ?? ''}`] = order.map((c) =>
      this.spec(c),
    );
  }

  getComponentOrder(options: AreaOptions): OrderComponent[] {
    return (
      this.model.orders[`${this.slot(options)}|${options.when?.editMode ?? ''}`] ??
      this.model.orders[`${this.slot(options)}|`] ??
      []
    );
  }

  private matches(m: Matcher, list: OrderComponent[]): (c: OrderComponent, i: number) => boolean {
    if (m === 'first') {
      return (_, i) => i === 0;
    }
    if (m === 'last') {
      return (_, i) => i === list.length - 1;
    }
    if (typeof m === 'number') {
      return (_, i) => i === (m < 0 ? list.length + m : m);
    }
    if (typeof m === 'string') {
      const r = glob(m);
      return (c) => r.test(c.id);
    }
    return typeof m === 'function' ? m : (c) => Object.entries(m).every(([k, v]) => c[k] === v);
  }

  updateOrderComponent(
    options: AreaOptions & { match: Matcher },
    update: string | Partial<OrderComponent> | ((c: OrderComponent) => Partial<OrderComponent>),
  ): { updated: number; order: OrderComponent[] } {
    const order = this.getComponentOrder(options);
    const hit = this.matches(options.match, order);
    let updated = 0;
    const next = order.map((c, i) =>
      hit(c, i)
        ? (updated++,
          typeof update === 'string'
            ? { id: update }
            : { ...c, ...(typeof update === 'function' ? update(c) : update) })
        : c,
    ) as OrderComponent[];
    this.setComponentOrder(options, next);
    return { updated, order: next };
  }

  removeOrderComponent(options: AreaOptions & { match: Matcher }): {
    removed: number;
    order: OrderComponent[];
  } {
    const order = this.getComponentOrder(options);
    const hit = this.matches(options.match, order);
    const next = order.filter((c, i) => !hit(c, i));
    this.setComponentOrder(options, next);
    return { removed: order.length - next.length, order: next };
  }

  insertOrderComponent(
    options: InsertOptions,
    components: string | OrderComponent | (string | OrderComponent)[],
  ): { inserted: boolean; order: OrderComponent[] } {
    const next = [...this.getComponentOrder(options)];
    const add = (Array.isArray(components) ? components : [components]).map((c) => this.spec(c));
    let at =
      options.position === 'start'
        ? 0
        : typeof options.position === 'number'
          ? options.position < 0
            ? next.length + options.position
            : options.position
          : next.length;
    const anchor = options.before ?? options.after;
    if (anchor !== undefined) {
      const i = next.findIndex(this.matches(anchor, next));
      if (i < 0) {
        return { inserted: false, order: next };
      }
      at = options.before !== undefined ? i : i + 1;
    }
    next.splice(at, 0, ...add);
    this.setComponentOrder(options, next);
    return { inserted: true, order: next };
  }

  private insertAt(
    area: AreaOptions,
    match: Matcher,
    c: string | OrderComponent,
    location: InsertLocation = 'after',
  ): { inserted: boolean; order: OrderComponent[] } {
    const next = [...this.getComponentOrder(area)];
    const i = next.findIndex(this.matches(match, next));
    if (i < 0) {
      return { inserted: false, order: next };
    }
    if (location === 'asChild') {
      next[i] = { ...next[i]!, children: [...(next[i]!.children ?? []), this.spec(c)] };
    } else {
      next.splice(location === 'after' ? i + 1 : i, location === 'replace' ? 1 : 0, this.spec(c));
    }
    this.setComponentOrder(area, next);
    return { inserted: true, order: next };
  }

  setDockOrder(o: (string | OrderComponent)[], when?: AreaOptions['when']): void {
    this.setComponentOrder({ in: 'ly.img.dock', when }, o);
  }

  getDockOrder(when?: AreaOptions['when']): OrderComponent[] {
    return this.getComponentOrder({ in: 'ly.img.dock', when });
  }

  updateDockOrderComponent(
    m: Matcher,
    u: Parameters<UserInterfaceAPI['updateOrderComponent']>[1],
    when?: AreaOptions['when'],
  ) {
    return this.updateOrderComponent({ in: 'ly.img.dock', match: m, when }, u);
  }

  removeDockOrderComponent(m: Matcher, when?: AreaOptions['when']) {
    return this.removeOrderComponent({ in: 'ly.img.dock', match: m, when });
  }

  insertDockOrderComponent(
    m: Matcher,
    c: string | OrderComponent,
    l?: InsertLocation,
    when?: AreaOptions['when'],
  ) {
    return this.insertAt({ in: 'ly.img.dock', when }, m, c, l);
  }

  setInspectorBarOrder(o: (string | OrderComponent)[], when?: AreaOptions['when']): void {
    this.setComponentOrder({ in: 'ly.img.inspector.bar', when }, o);
  }

  getInspectorBarOrder(when?: AreaOptions['when']): OrderComponent[] {
    return this.getComponentOrder({ in: 'ly.img.inspector.bar', when });
  }

  updateInspectorBarOrderComponent(
    m: Matcher,
    u: Parameters<UserInterfaceAPI['updateOrderComponent']>[1],
    when?: AreaOptions['when'],
  ) {
    return this.updateOrderComponent({ in: 'ly.img.inspector.bar', match: m, when }, u);
  }

  removeInspectorBarOrderComponent(m: Matcher, when?: AreaOptions['when']) {
    return this.removeOrderComponent({ in: 'ly.img.inspector.bar', match: m, when });
  }

  insertInspectorBarOrderComponent(
    m: Matcher,
    c: string | OrderComponent,
    l?: InsertLocation,
    when?: AreaOptions['when'],
  ) {
    return this.insertAt({ in: 'ly.img.inspector.bar', when }, m, c, l);
  }

  setCanvasMenuOrder(o: (string | OrderComponent)[], when?: AreaOptions['when']): void {
    this.setComponentOrder({ in: 'ly.img.canvas.menu', when }, o);
  }

  getCanvasMenuOrder(when?: AreaOptions['when']): OrderComponent[] {
    return this.getComponentOrder({ in: 'ly.img.canvas.menu', when });
  }

  updateCanvasMenuOrderComponent(
    m: Matcher,
    u: Parameters<UserInterfaceAPI['updateOrderComponent']>[1],
    when?: AreaOptions['when'],
  ) {
    return this.updateOrderComponent({ in: 'ly.img.canvas.menu', match: m, when }, u);
  }

  removeCanvasMenuOrderComponent(m: Matcher, when?: AreaOptions['when']) {
    return this.removeOrderComponent({ in: 'ly.img.canvas.menu', match: m, when });
  }

  insertCanvasMenuOrderComponent(
    m: Matcher,
    c: string | OrderComponent,
    l?: InsertLocation,
    when?: AreaOptions['when'],
  ) {
    return this.insertAt({ in: 'ly.img.canvas.menu', when }, m, c, l);
  }

  setNavigationBarOrder(o: (string | OrderComponent)[], when?: AreaOptions['when']): void {
    this.setComponentOrder({ in: 'ly.img.navigation.bar', when }, o);
  }

  getNavigationBarOrder(when?: AreaOptions['when']): OrderComponent[] {
    return this.getComponentOrder({ in: 'ly.img.navigation.bar', when });
  }

  updateNavigationBarOrderComponent(
    m: Matcher,
    u: Parameters<UserInterfaceAPI['updateOrderComponent']>[1],
    when?: AreaOptions['when'],
  ) {
    return this.updateOrderComponent({ in: 'ly.img.navigation.bar', match: m, when }, u);
  }

  removeNavigationBarOrderComponent(m: Matcher, when?: AreaOptions['when']) {
    return this.removeOrderComponent({ in: 'ly.img.navigation.bar', match: m, when });
  }

  insertNavigationBarOrderComponent(
    m: Matcher,
    c: string | OrderComponent,
    l?: InsertLocation,
    when?: AreaOptions['when'],
  ) {
    return this.insertAt({ in: 'ly.img.navigation.bar', when }, m, c, l);
  }

  setCanvasBarOrder(o: (string | OrderComponent)[], at: 'top' | 'bottom', when?: AreaOptions['when']): void {
    this.setComponentOrder({ in: 'ly.img.canvas.bar', at, when }, o);
  }

  getCanvasBarOrder(at: 'top' | 'bottom', when?: AreaOptions['when']): OrderComponent[] {
    return this.getComponentOrder({ in: 'ly.img.canvas.bar', at, when });
  }

  updateCanvasBarOrderComponent(
    m: Matcher,
    u: Parameters<UserInterfaceAPI['updateOrderComponent']>[1],
    at: 'top' | 'bottom',
    when?: AreaOptions['when'],
  ) {
    return this.updateOrderComponent({ in: 'ly.img.canvas.bar', at, match: m, when }, u);
  }

  removeCanvasBarOrderComponent(m: Matcher, at: 'top' | 'bottom', when?: AreaOptions['when']) {
    return this.removeOrderComponent({ in: 'ly.img.canvas.bar', at, match: m, when });
  }

  insertCanvasBarOrderComponent(
    m: Matcher,
    c: string | OrderComponent,
    at: 'top' | 'bottom',
    l?: InsertLocation,
    when?: AreaOptions['when'],
  ) {
    return this.insertAt({ in: 'ly.img.canvas.bar', at, when }, m, c, l);
  }

  // Messages
  showNotification(n: string | Notification): string {
    const id = `n${++serial}`;
    const note = typeof n === 'string' ? { message: n } : n;
    this.model.notifications.push({ ...note, id });
    const ms =
      typeof note.duration === 'number'
        ? note.duration
        : { short: 2500, medium: 4500, long: 9000, infinite: Infinity }[
            note.duration ?? (note.type === 'loading' ? 'infinite' : 'medium')
          ];
    if (Number.isFinite(ms)) {
      setTimeout(() => this.dismissNotification(id), ms);
    }
    return id;
  }

  dismissNotification(id: string): void {
    const i = this.model.notifications.findIndex((n) => n.id === id);
    if (i >= 0) {
      this.model.notifications.splice(i, 1)[0]!.onDismiss?.();
    }
  }

  updateNotification(id: string, n: Partial<Notification>): void {
    const at = this.model.notifications.find((x) => x.id === id);
    if (at) {
      Object.assign(at, n);
    }
  }

  showDialog(d: string | Dialog): string {
    const id = `d${++serial}`;
    this.model.dialogs.push({ ...(typeof d === 'string' ? { content: d } : d), id });
    return id;
  }

  updateDialog(id: string, d: Partial<Dialog> | ((d: Dialog) => Partial<Dialog>)): void {
    const at = this.model.dialogs.find((x) => x.id === id);
    if (at) {
      Object.assign(at, typeof d === 'function' ? d(at) : d);
    }
  }

  closeDialog(id: string): void {
    const i = this.model.dialogs.findIndex((x) => x.id === id);
    if (i >= 0) {
      this.model.dialogs.splice(i, 1)[0]!.onClose?.();
    }
  }

  // Asset library
  addAssetLibraryEntry(entry: AssetLibraryEntry): void {
    this.removeAssetLibraryEntry(entry.id);
    this.model.entries.push(markRaw(entry));
  }

  getAssetLibraryEntry(id: string): AssetLibraryEntry | undefined {
    return this.model.entries.find((e) => e.id === id);
  }

  updateAssetLibraryEntry(
    id: string,
    update: Partial<AssetLibraryEntry> | ((e: AssetLibraryEntry) => Partial<AssetLibraryEntry>),
  ): void {
    const i = this.model.entries.findIndex((e) => e.id === id);
    if (i >= 0) {
      const e = this.model.entries[i]!;
      this.model.entries[i] = markRaw({ ...e, ...(typeof update === 'function' ? update(e) : update) });
    }
  }

  removeAssetLibraryEntry(id: string): void {
    this.model.entries = this.model.entries.filter((e) => e.id !== id);
  }

  findAllAssetLibraryEntries(): string[] {
    return this.model.entries.map((e) => e.id);
  }

  // Shared state
  setGlobalStateValue<T>(id: string, value: T): void {
    this.model.globals[id] = value;
    for (const fn of this.globalListeners.get(id) ?? []) {
      fn(value);
    }
    this.invalidate();
  }

  getGlobalStateValue<T>(id: string, fallback?: T): T {
    return (id in this.model.globals ? this.model.globals[id] : fallback) as T;
  }

  hasGlobalStateValue(id: string): boolean {
    return id in this.model.globals;
  }

  onGlobalStateChanged<T>(id: string, fn: (value: T) => void): Unsubscribe {
    const set = this.globalListeners.get(id) ?? new Set();
    this.globalListeners.set(id, set);
    set.add(fn);
    return () => void set.delete(fn);
  }

  readonly experimental = {
    setGlobalStateValue: this.setGlobalStateValue.bind(this),
    getGlobalStateValue: this.getGlobalStateValue.bind(this),
    hasGlobalStateValue: this.hasGlobalStateValue.bind(this),
  };
}
