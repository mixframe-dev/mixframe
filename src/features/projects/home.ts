/** Where projects live and how one gets opened: what the launch screen shows and does. */
import { reactive } from 'vue';
import { type Access, filesIn, type Place, placed, PROJECT, fileName } from '../../storage/places';
import { placesOf } from './places-of';
import type { ProjectInfo } from '../../storage/storage';
import { report } from '../../editor/components/builder';
import type { LaunchOptions, PlacesConfig, Starter } from '../../editor/api/types';
import type { Preset } from '../../editor/state/presets';
import type { Mixframe } from '../../editor/sdk';

export type { LaunchOptions, PlacesConfig, Starter };
export interface Shelf {
  place: Place;
  access: Access;
  projects: ProjectInfo[];
  state: 'idle' | 'loading' | 'ready' | 'failed';
  message: string;
  where?: string;
}

const recall = (s: () => Storage, key: string): string | null => {
  try {
    return s().getItem(key);
  } catch {
    return null;
  }
};
const remember = (s: () => Storage, key: string, v: string | null): void => {
  try {
    if (v === null) {
      s().removeItem(key);
    } else {
      s().setItem(key, v);
    }
  } catch {
    /* Storage is off here. */
  }
};
const session = (): Storage => sessionStorage;
const local = (): Storage => localStorage;

export class Home {
  readonly state = reactive({
    open: false,
    busy: '' as string,
    shelves: [] as Shelf[],
    at: null as string | null,
    ready: false,
  });

  /** Set once the launch screen has a part to play. */
  active = false;
  private link: ReturnType<typeof placed> | null = null;
  constructor(private readonly sdk: Mixframe) {}
  private key(name: 'open' | 'place' | 'level'): string {
    return this.sdk.nameInStorage(name);
  }

  get options(): LaunchOptions {
    const l = this.sdk.config.launch;
    return typeof l === 'object' ? l : {};
  }

  /** Whether the editor starts here. */
  get wanted(): boolean {
    const { launch, places, project } = this.sdk.config;
    return launch !== false && !!(launch || places) && !project?.id;
  }

  get here(): Shelf | null {
    return this.state.shelves.find((s) => s.place.id === this.state.at) ?? null;
  }

  /** Finds out what works on this page, then goes back to the project that was open before a reload, or shows the screen. */
  async start(): Promise<void> {
    this.active = true;
    const { sdk } = this;
    const level = recall(local, this.key('level')) as Preset | null;
    if (level && this.options.interfaces !== false && ['minimal', 'default', 'advanced'].includes(level)) {
      sdk.ui.setPreset(level);
    }
    this.state.shelves = (await placesOf(sdk.config.places, sdk.product.id)).map((place) => ({
      place,
      access: 'ready',
      projects: [],
      state: 'idle',
      message: '',
    }));
    await Promise.all(
      this.state.shelves.map(async (s) => {
        s.access = await (s.place.access?.() ?? Promise.resolve('ready' as const)).catch(
          () => 'none' as const,
        );
        s.where = s.place.where?.();
      }),
    );
    const last = recall(local, this.key('place'));
    this.state.at =
      (this.state.shelves.find((s) => s.place.id === last) ?? this.state.shelves[0])?.place.id ?? null;
    this.state.ready = true;
    await this.blank();
    sdk.project.begin();
    void sdk.engine.store.on('history', () => {
      if (!this.state.open) {
        this.mark();
      }
    });
    const was = recall(session, this.key('open'));
    if (was) {
      try {
        const { place, id, starter } = JSON.parse(was) as { place?: string; id?: string; starter?: string };
        const shelf = this.state.shelves.find((s) => s.place.id === place);
        if (shelf && id && shelf.access === 'ready') {
          await this.open(shelf, id);
          return;
        }
        const s = !id && starter ? this.options.starters?.find((x) => x.id === starter) : undefined;
        if (s) {
          await this.begin(s);
          return;
        }
      } catch (e) {
        report(sdk, e);
      }
    }
    this.show();
  }

  /** Whether there is work open that something new must not replace unasked. */
  get worked(): boolean {
    const { block, editor, scene } = this.sdk.engine;
    if (this.state.open || scene.get() === null) {
      return false;
    }
    const pages = scene.getPages();
    const holds = (id: number): boolean =>
      block.getChildren(id).some((c) => !block.getType(c).endsWith('/track') || holds(c));
    return pages.length > 1 || editor.canUndo() || pages.some(holds);
  }

  /** Asks before another project takes the place of the open one, and puts that away safely. */
  async mayReplace(name: string): Promise<boolean> {
    if (!this.worked) {
      return true;
    }
    const kept = this.sdk.project.store !== null;
    return (
      (await this.ask(
        this.sdk.i18n.translate('Open “{name}”?').replace('{name}', name),
        kept
          ? 'The project you have open is saved and closed first.'
          : 'It takes the place of the project you have open, which isn’t kept anywhere yet.',
        'Open',
      )) &&
      (!kept || (await this.settle()))
    );
  }

  /** Leaves the open project, saved, and shows the choices. */
  async leave(): Promise<void> {
    if (await this.settle()) {
      this.show();
    }
  }

  /** Puts the open project away safely. False when the person would rather stay with it. */
  async settle(): Promise<boolean> {
    if (this.state.open) {
      return true;
    }
    const { sdk } = this;
    const { project, engine } = sdk;
    const page = engine.scene.getCurrentPage();
    if (page !== null) {
      engine.block.setPlaying(page, false);
    }
    if (
      !project.store &&
      engine.editor.canUndo() &&
      !(await this.ask(
        'Leave this project?',
        'It isn’t kept anywhere yet. Save it as a file first if you want it back.',
        'Leave',
      ))
    ) {
      return false;
    }
    await project.flush();
    if (
      project.unsaved &&
      project.state.status === 'failed' &&
      !(await this.ask(
        'Leave this project?',
        `The last changes could not be saved: ${project.state.message}`,
        'Leave',
      ))
    ) {
      return false;
    }
    clearTimeout(this.marking);
    remember(session, this.key('open'), null);
    return true;
  }

  show(): void {
    this.active = true;
    this.state.open = true;
    this.state.busy = '';
    this.state.shelves.forEach((s) => void this.refresh(s));
  }

  ask(title: string, message: string, yes: string): Promise<boolean> {
    const { ui } = this.sdk;
    return new Promise((ok) =>
      ui.showDialog({
        type: 'warning',
        content: { title, message },
        cancel: {
          label: 'Cancel',
          onClick: ({ id }) => {
            ui.closeDialog(id);
            ok(false);
          },
        },
        actions: {
          label: yes,
          onClick: ({ id }) => {
            ui.closeDialog(id);
            ok(true);
          },
        },
      }),
    );
  }

  async refresh(s: Shelf): Promise<void> {
    if (s.access !== 'ready') {
      return;
    }
    if (s.state !== 'ready') {
      s.state = 'loading';
    }
    try {
      const l = await s.place.list();
      s.projects = l;
      s.state = 'ready';
      s.message = '';
    } catch (e) {
      s.state = 'failed';
      s.message = (e as Error).message;
    }
  }

  /** Choose where new projects are kept. Has to come from a click: a folder may ask for permission. */
  async choose(s: Shelf, again = false): Promise<void> {
    if (s.access !== 'ready' || again) {
      try {
        await s.place.connect?.(again);
      } catch (e) {
        if ((e as Error).name === 'AbortError') {
          return;
        }
        throw e;
      }
      s.access = await (s.place.access?.() ?? Promise.resolve('ready' as const));
      s.where = s.place.where?.();
      if (s.access !== 'ready') {
        return;
      }
      s.state = 'idle';
    }
    this.state.at = s.place.id;
    remember(local, this.key('place'), s.place.id);
    await this.refresh(s);
  }

  level(p: Preset): void {
    this.sdk.ui.setPreset(p);
    this.keepLevel(p);
  }

  /** @internal */
  keepLevel(p: Preset): void {
    if (this.active) {
      remember(local, this.key('level'), p);
    }
  }

  /** A new project: empty, or from something ready-made. It is kept from the first edit on, or at once when it is given a name. */
  async begin(
    from?: Starter,
    start: { name?: string; width?: number; height?: number; frameRate?: number } = {},
  ): Promise<void> {
    if (!(await this.settle())) {
      return;
    }
    await this.work(from ? 'Opening' : 'Starting', async () => {
      const { sdk } = this;
      let s = this.here;
      if (s && s.access !== 'ready') {
        await this.choose(s);
        if ((s.access as Access) !== 'ready') {
          return false;
        }
        s = this.here;
      }
      await this.change(s);
      if (from) {
        await from.open(sdk);
      } else {
        const { engine } = sdk;
        const { width, height, frameRate } = start;
        if (width && height) {
          sdk.edits.resizeFrame(width, height);
        }
        if (frameRate) {
          engine.block.setFloat(engine.scene.get()!, 'scene/frameRate', frameRate);
        }
        engine.store.clearHistory();
      }
      sdk.project.begin(from?.name ?? (start.name?.trim() || this.fresh(s)));
      remember(session, this.key('open'), from ? JSON.stringify({ starter: from.id }) : null);
      if (s && start.name) {
        await sdk.project.save(true);
        this.mark();
      }
      return true;
    });
  }

  async open(s: Shelf, id: string): Promise<void> {
    await this.work('Opening', async () => {
      if (s.access !== 'ready') {
        await this.choose(s);
        if ((s.access as Access) !== 'ready') {
          return false;
        }
      }
      const { project } = this.sdk;
      await this.change(s);
      await project.open(id);
      this.sdk.edits.interchange.media.forget();
      this.state.at = s.place.id;
      remember(local, this.key('place'), s.place.id);
      this.restock();
      this.mark();
      return true;
    });
  }

  /** A project from a file, kept from now on where new ones go. */
  async read(text?: string, name?: string): Promise<void> {
    const { sdk } = this;
    let scene = text;
    let title = name;
    if (text === undefined && !(await this.settle())) {
      return;
    }
    if (scene === undefined && this.here?.place.pick) {
      const s = this.here;
      const id = await s.place.pick!();
      if (id) {
        await this.open(s, id);
      }
      return;
    }
    if (scene === undefined) {
      const [f] = await sdk.utils.pickFiles('.json,application/json', false);
      if (!f) {
        return;
      }
      scene = await f.text();
      title = f.name;
    }
    await this.work('Opening', async () => {
      await sdk.engine.scene.parse(scene!);
      const s = this.here?.access === 'ready' ? this.here : null;
      await this.change(s);
      await sdk.engine.scene.loadFromString(scene!);
      sdk.project.begin((title ?? 'Project').replace(/(-with-media)?\.json$/i, ''));
      this.restock();
      if (s) {
        await sdk.project.save(true);
      }
      this.mark();
      return true;
    });
  }

  async rename(s: Shelf, p: ProjectInfo, name: string): Promise<void> {
    if (!(name = name.trim()) || name === p.name) {
      return;
    }
    const f = await s.place.load(p.id);
    await s.place.save({ id: p.id, name, scene: f.scene, version: f.version });
    const { project } = this.sdk;
    if (project.state.id === p.id && this.linked === s.place.id) {
      await this.change(s, false);
      project.begin();
    }
    await this.refresh(s);
  }

  /** Media dropped on the launch screen: a project of its own. */
  async drop(files: File[]): Promise<void> {
    const only = files.length === 1 && /\.json$/i.test(files[0]!.name);
    if (!only) {
      await this.begin();
    }
    if (only || !this.state.open) {
      await this.sdk.actions.run('files.open', files);
    }
  }

  async remove(s: Shelf, p: ProjectInfo): Promise<void> {
    if (
      !(await this.ask(
        `Delete “${p.name}”?`,
        s.place.removal ?? 'The project and the media kept with it are gone for good.',
        'Delete',
      ))
    ) {
      return;
    }
    const { project } = this.sdk;
    if (project.state.id === p.id && this.linked === s.place.id) {
      await this.change(s, false);
      project.begin();
    }
    await s.place.remove(p.id);
    s.projects = s.projects.filter((x) => x.id !== p.id);
    await this.refresh(s);
  }

  /** Copies the open project, media and all, to another place, and goes on there. */
  async copyTo(s: Shelf): Promise<void> {
    if (s.access !== 'ready') {
      await s.place.connect?.();
      s.access = await (s.place.access?.() ?? Promise.resolve('ready' as const));
      s.where = s.place.where?.();
      if (s.access !== 'ready') {
        return;
      }
    }
    const { sdk } = this;
    const { project, engine } = sdk;
    const signal = new AbortController().signal;
    await project.flush();
    const id = await s.place.reserve(project.state.name);
    let scene = await engine.scene.saveToString();
    // Media that only lives in this visit comes along too.
    const loose = [...new Set([...scene.matchAll(/blob:[^"\\]+/g)].map((m) => m[0]))];
    const files = [
      ...filesIn(scene).map((f): [string, string] => [PROJECT + f, f]),
      ...loose.map((u): [string, string] => [
        u,
        fileName(sdk.edits.interchange.media.record(u).name || 'media'),
      ]),
    ];
    const note = sdk.ui.showNotification({
      type: 'loading',
      message: 'Copying the project',
      duration: 'infinite',
    });
    try {
      for (const [i, [uri, file]] of files.entries()) {
        sdk.ui.updateNotification(note, { message: `Copying media, ${i + 1} of ${files.length}` });
        const r = await fetch(engine.editor.getAbsoluteURI(uri));
        if (!r.ok) {
          throw new Error('A media file could not be read');
        }
        await s.place.put(id, file, await r.blob(), { signal, progress: () => {} });
        if (!uri.startsWith(PROJECT)) {
          scene = scene.replaceAll(uri, PROJECT + file);
        }
      }
      await s.place.save({ id, name: project.state.name, scene });
    } finally {
      sdk.ui.dismissNotification(note);
    }
    await this.open(s, id);
  }

  private linked: string | null = null;
  /** A reload comes back to this. */
  private mark(): void {
    const { id } = this.sdk.project.state;
    if (id !== null && this.linked) {
      remember(session, this.key('open'), JSON.stringify({ place: this.linked, id }));
    } else if (this.linked) {
      clearTimeout(this.marking);
      this.marking = setTimeout(() => {
        if (this.sdk.project.state.id !== null && !this.state.open) {
          this.mark();
        }
      }, 1500);
    }
  }

  private marking: ReturnType<typeof setTimeout> | undefined;
  /** Puts the open project away before its media stops being reachable, then turns to another place. */
  private async change(s: Shelf | null, save = true): Promise<void> {
    const { project } = this.sdk;
    if (save) {
      await project.flush();
    }
    project.use(null);
    await this.shelve();
    await this.blank();
    this.use(s);
  }

  private use(s: Shelf | null): void {
    const { sdk } = this;
    this.link?.forget();
    this.link = null;
    this.linked = s?.place.id ?? null;
    if (!s) {
      sdk.useStorage(null);
      sdk.project.use(null);
      return;
    }
    const link = (this.link = placed(s.place, () => sdk.project.identify()));
    sdk.useStorage(link.storage);
    sdk.project.use(link.projects, {
      scope: s.place.id,
      reserve: (n) => s.place.reserve(n),
      picture: () => this.picture(),
    });
  }

  /** A name no other project there has. */
  fresh(s: Shelf | null): string {
    const taken = new Set(s?.projects.map((p) => p.name));
    for (let n = 1; ; n++) {
      const name = n === 1 ? 'Untitled' : `Untitled ${n}`;
      if (!taken.has(name)) {
        return name;
      }
    }
  }

  private async blank(): Promise<void> {
    await this.sdk.product.blank(this.sdk);
    this.sdk.edits.interchange.media.forget();
    this.sdk.engine.store.clearHistory();
  }

  /** One project's media doesn't belong in the next one's library. */
  private async shelve(): Promise<void> {
    const { asset } = this.sdk.engine;
    this.sdk.edits.interchange.media.forget();
    this.sdk.ui.setGlobalStateValue('nle.source', null);
    for (const kind of ['video', 'audio', 'image']) {
      const id = `ly.img.${kind}.upload`;
      if (asset.findAllSources().includes(id)) {
        for (const a of (await asset.findAssets(id, { page: 0, perPage: 5000 })).assets) {
          asset.removeAssetFromSource(id, a.id);
        }
      }
    }
  }

  /** Media that was imported but isn't on the timeline is only in the notes: put it back in the library. */
  private restock(): void {
    const { asset, scene, block: B } = this.sdk.engine;
    const s = scene.get();
    if (s === null) {
      return;
    }
    const { media } = this.sdk.edits.interchange;
    for (const key of B.findAllMetadata(s)) {
      if (key.startsWith('media:')) {
        const uri = key.slice(6);
        const r = media.record(uri);
        const source = `ly.img.${r.kind}.upload`;
        if (!r.kind || /^(blob|data):/.test(uri) || !asset.findAllSources().includes(source)) {
          continue;
        }
        asset.addAssetToSource(source, {
          id: uri,
          label: { en: r.name },
          meta: {
            uri,
            kind: r.kind,
            ...(r.duration ? { duration: String(r.duration) } : {}),
            ...(r.width ? { width: r.width, height: r.height } : {}),
          },
        } as never);
      }
    }
  }

  /** What the viewer shows, small. */
  private picture(): Promise<Blob | null> {
    const { runtime } = this.sdk.engine;
    return new Promise((ok) => {
      const off = runtime.watchFrames((from) => {
        try {
          const k = 480 / Math.max(1, from.width);
          const c = document.createElement('canvas');
          c.width = 480;
          c.height = Math.max(1, Math.round(from.height * k));
          c.getContext('2d')!.drawImage(from, 0, 0, c.width, c.height);
          c.toBlob((b) => ok(b), 'image/jpeg', 0.8);
        } catch {
          ok(null);
        }
        setTimeout(() => off());
      });
      setTimeout(() => {
        off();
        ok(null);
      }, 1500);
    });
  }

  private async work(what: string, go: () => Promise<boolean>, then?: () => void): Promise<void> {
    this.state.busy = what;
    try {
      if (await go()) {
        this.state.open = false;
        then?.();
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        report(this.sdk, e);
        this.state.open = true;
      }
    } finally {
      this.state.busy = '';
      this.sdk.invalidate();
    }
  }
}
