import { createApp, markRaw, shallowReactive, type App } from 'vue';
import { EngineError } from '../../core/errors';
import type { Configuration, LaunchOptions } from '../../editor/api/types';
import type { Mixframe } from '../../editor/sdk';
import { catchStrayDrops } from '../../editor/shell/stray-drops';
import base from '../../editor/theme/base.css?inline';
import components from '../../editor/theme/components.css?inline';
import { loadFont } from '../../editor/theme/font';
import shell from '../../editor/theme/shell.css?inline';
import { type AppName, APPS, type SuiteApp } from './apps';
import FrontPage from './FrontPage.vue';
import { Recents } from './recents';
import styles from './styles.css?inline';

export interface SuiteConfiguration extends Configuration {
  /** Which editors to offer, in this order, by name or as an editor of your own. With one there is no front page. */
  use: readonly (AppName | SuiteApp)[];
  /** Settings of one editor on top of the shared ones, by its name. */
  apps?: Record<string, Configuration>;
  /** Above the choices on the front page. */
  title?: string;
  /** Runs whenever an editor has opened. */
  onOpen?(editor: Mixframe, app: SuiteApp): void | Promise<void>;
}
interface SuiteState {
  /** The editor in front, or null on the front page. */
  app: string | null;
  /** The editor that is being opened. */
  opening: string | null;
  message: string;
}
/** Objects whose parts are settings of their own. */
const MERGED = ['ui', 'launch', 'places', 'callbacks', 'slots', 'actions'] as const;

function appOf(x: AppName | SuiteApp): SuiteApp {
  if (typeof x === 'object') {
    return x;
  }
  const app = Object.hasOwn(APPS, x) ? APPS[x] : undefined;
  if (!app) {
    throw new EngineError(`There is no editor called "${x}". There are: ${Object.keys(APPS).join(', ')}`);
  }
  return app;
}

/** Several editors in one place, with a page in front to choose from. */
export class Suite {
  readonly apps: readonly SuiteApp[];
  readonly state = shallowReactive<SuiteState>({ app: null, opening: null, message: '' });
  /** The editor that is open now. */
  editor: Mixframe | null = null;
  /** Projects of all editors. @internal */
  readonly recents: Recents;
  private readonly page: HTMLElement;
  private readonly front: App;
  private stage: HTMLElement | null = null;
  private turn: Promise<unknown> = Promise.resolve();
  private over = false;
  private readonly unguard = catchStrayDrops();

  /** Use `create`. @internal */
  private constructor(
    private readonly host: HTMLElement,
    readonly config: SuiteConfiguration,
  ) {
    markRaw(this);
    this.apps = config.use.map(appOf);
    if (!this.apps.length) {
      throw new EngineError('Name at least one editor in `use`');
    }
    if (new Set(this.apps.map(({ id }) => id)).size < this.apps.length) {
      throw new EngineError('An editor is named twice in `use`');
    }
    this.recents = new Recents(this);
    loadFont();
    this.page = document.createElement('div');
    this.page.style.cssText = 'display:block;width:100%;height:100%;position:relative';
    const shadow = this.page.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = [base, components, shell, styles, config.ui?.css ?? ''].join('\n');
    const target = document.createElement('div');
    target.style.height = '100%';
    shadow.append(style, target);
    this.front = createApp(FrontPage, { suite: this });
    if (this.many) {
      this.host.append(this.page);
      this.front.mount(target);
    }
  }

  /** Puts a suite in an element: `Suite.create('#editor', { use: ['video', 'image'] })`. */
  static async create(container: HTMLElement | string, config: SuiteConfiguration): Promise<Suite> {
    const host = typeof container === 'string' ? document.querySelector<HTMLElement>(container) : container;
    if (!host) {
      throw new EngineError(`No element matches "${String(container)}"`);
    }
    const suite = new Suite(host, config);
    const last = suite.many ? suite.recall() : suite.apps[0]!.id;
    if (last && suite.apps.some(({ id }) => id === last)) {
      await suite.open(last);
    } else {
      void suite.recents.look();
    }
    return suite;
  }

  /** Whether there is anything to choose. */
  get many(): boolean {
    return this.apps.length > 1;
  }

  /** The settings one editor gets: the shared ones, its own, and those from `apps`. */
  settings(app: SuiteApp): Configuration {
    const { use: _use, apps, title: _title, onOpen: _onOpen, ...shared } = this.config;
    const out: Record<string, unknown> = { ...shared };
    for (const more of [app.config, apps?.[app.id]]) {
      for (const [k, v] of Object.entries(more ?? {})) {
        const was = out[k];
        const merge = (MERGED as readonly string[]).includes(k) && isObject(was) && isObject(v);
        out[k] = merge ? { ...was, ...v } : v;
      }
    }
    const launch = out['launch'] as Configuration['launch'];
    if (launch !== false && (launch || out['places'])) {
      const given: LaunchOptions = typeof launch === 'object' ? launch : {};
      out['launch'] = { title: app.label, ...given };
    }
    return out;
  }

  /** Opens an editor, with a project of it if you name one. */
  open(id: string, project?: { place: string; id: string }): Promise<Mixframe> {
    return this.next(async () => {
      const app = this.apps.find((a) => a.id === id);
      if (!app) {
        throw new EngineError(`This suite has no editor called "${id}"`);
      }
      Object.assign(this.state, { opening: id, message: '' });
      try {
        if (this.state.app !== id || !this.editor) {
          const Editor = await app.load();
          this.close();
          const stage = (this.stage = document.createElement('div'));
          stage.style.cssText = 'position:absolute;inset:0;visibility:hidden';
          if (getComputedStyle(this.host).position === 'static') {
            this.host.style.position = 'relative';
          }
          this.host.append(stage);
          const editor = await Editor.create(stage, {
            ...this.settings(app),
            ...(this.many ? { suite: { leave: () => this.home() } } : {}),
          });
          this.editor = editor;
          await editor.addDefaultAssetSources();
          if (!editor.home.active) {
            await editor.product.blank(editor);
          }
        }
        const editor = this.editor!;
        const shelf = project && editor.home.state.shelves.find((s) => s.place.id === project.place);
        if (shelf) {
          await editor.home.open(shelf, project.id);
        }
        await this.config.onOpen?.(editor, app);
        this.stage!.style.visibility = '';
        this.page.style.display = 'none';
        this.state.app = id;
        this.keep(id);
        return editor;
      } catch (e) {
        this.close();
        this.page.style.display = 'block';
        this.state.message = (e as Error).message;
        throw e;
      } finally {
        this.state.opening = null;
      }
    });
  }

  /** Files dropped on the front page: opens the editor that suits all of them best, with a new project. */
  async drop(files: File[]): Promise<void> {
    const fits = await Promise.all(
      this.apps.map(async (app) => {
        const each = await Promise.all(files.map((f) => app.suits?.(f, () => f.text()) ?? 0));
        return { app, fit: each.includes(0) ? 0 : each.reduce((a, b) => a + b, 0) };
      }),
    );
    const best = fits.sort((a, b) => b.fit - a.fit)[0];
    if (!files.length || !best?.fit) {
      this.state.message = 'None of the editors here opens these files';
      return;
    }
    const editor = await this.open(best.app.id);
    await (editor.home.active ? editor.home.drop(files) : editor.actions.run('files.open', files));
  }

  /** Back to the front page. The open project is saved first; people can stay when it can't be. */
  home(): Promise<boolean> {
    return this.next(async () => {
      if (!this.many) {
        return false;
      }
      if (this.editor && !(await this.editor.home.settle())) {
        return false;
      }
      this.keep(null);
      this.page.style.display = 'block';
      this.close();
      await this.recents.look();
      return true;
    });
  }

  dispose(): void {
    this.over = true;
    this.unguard();
    this.close();
    this.recents.dispose();
    if (this.many) {
      this.front.unmount();
    }
    this.page.remove();
  }

  private close(): void {
    this.editor?.dispose();
    this.editor = null;
    this.stage?.remove();
    this.stage = null;
    this.state.app = null;
  }

  /** One thing after the other: an editor that is still opening can't be closed halfway. */
  private next<T>(go: () => Promise<T>): Promise<T> {
    const done = this.turn
      .catch(() => {})
      .then(() => {
        if (this.over) {
          throw new EngineError('This suite is gone');
        }
        return go();
      });
    this.turn = done;
    return done;
  }

  // A reload comes back to the editor that was open.
  private recall(): string | null {
    try {
      return sessionStorage.getItem('suite.app');
    } catch {
      return null;
    }
  }

  private keep(id: string | null): void {
    if (!this.many) {
      return;
    }
    try {
      if (id) {
        sessionStorage.setItem('suite.app', id);
      } else {
        sessionStorage.removeItem('suite.app');
      }
    } catch {
      /* Storage is off here. */
    }
  }
}
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
