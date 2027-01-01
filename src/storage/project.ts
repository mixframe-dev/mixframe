/** One open project: loading, autosave, conflicts, versions, recovery and live collaboration. */
import { reactive } from '@vue/reactivity';
import type { SavableDocument } from '../core/document';
import { type Draft, drafts } from './drafts';
import type { LiveSession, Present } from './live';
import type { ProjectFile, ProjectInfo, ProjectStore } from './storage';

export type ProjectStatus = 'none' | 'saved' | 'unsaved' | 'saving' | 'failed' | 'conflict';
export interface ProjectOptions {
  /** Open this one at the start. */
  id?: string;
  name?: string;
  /** Seconds of quiet before saving, or false. Default 2. */
  autosave?: number | false;
  /** Keep unsaved work in this browser. Default true. */
  recover?: boolean;
}
export interface ProjectEvents {
  conflict(): void;
  recovered(draft: Draft, restore: () => Promise<void>): void;
  error(e: Error): void;
  opened(): void;
}

export class Project {
  readonly state = reactive({
    id: null as string | null,
    name: 'Untitled',
    status: 'none' as ProjectStatus,
    message: '',
    people: [] as Present[],
  });

  events: ProjectEvents = { conflict: () => {}, recovered: () => {}, error: () => {}, opened: () => {} };
  private version: string | undefined;
  private saved: unknown = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private draftTimer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | null = null;
  private session: { close(): void } | null = null;
  private off: (() => void)[] = [];
  private opening = 0;

  /** For projects that keep themselves: where a new one gets its id, and a picture to show it by. */
  private own: {
    scope: string;
    reserve(name: string): Promise<string>;
    picture?(): Promise<Blob | null>;
  } | null = null;

  private naming: Promise<string> | null = null;
  private pictured = 0;
  private quiet = 0;
  constructor(
    private readonly document: SavableDocument,
    public store: ProjectStore | null,
    /** Set when several people can edit at once. */
    private readonly live: LiveSession | null = null,
    private readonly options: ProjectOptions = {},
  ) {
    if (options.name) {
      this.state.name = options.name;
    }
    this.off.push(this.document.on('history', () => this.changed()));
    // Notes about media aren't steps to undo, but they are part of the project.
    this.off.push(
      this.document.on('change', () => {
        if (!this.own || this.saved === null || !this.unsaved) {
          return;
        }
        if (Date.now() < this.quiet && this.state.status === 'saved') {
          this.saved = this.document.committed;
        } else if (this.state.id !== null) {
          this.changed();
        }
      }),
    );
    if (typeof globalThis.document !== 'undefined') {
      const hide = (): void => {
        if (globalThis.document.visibilityState === 'hidden' && this.own && this.unsaved) {
          void this.save().catch(() => {});
        }
      };
      globalThis.document.addEventListener('visibilitychange', hide);
      this.off.push(() => globalThis.document.removeEventListener('visibilitychange', hide));
    }
    if (typeof addEventListener !== 'undefined') {
      const leave = (e: BeforeUnloadEvent): void => {
        if (this.store && this.unsaved) {
          void this.draft();
          e.preventDefault();
        }
      };
      addEventListener('beforeunload', leave);
      this.off.push(() => removeEventListener('beforeunload', leave));
    }
  }

  get unsaved(): boolean {
    return this.store !== null && this.saved !== null && this.document.committed !== this.saved;
  }

  private get key(): string {
    return `${this.own ? `${this.own.scope}/` : ''}${this.state.id ?? 'new'}`;
  }

  /** Keep projects somewhere else from now on. With `own`, a project saves itself from its first edit. */
  use(store: ProjectStore | null, own: Project['own'] = null): void {
    this.opening++;
    this.leave();
    clearTimeout(this.timer);
    clearTimeout(this.draftTimer);
    this.store = store;
    this.own = own;
    this.saved = null;
    this.naming = null;
    this.version = undefined;
    Object.assign(this.state, { id: null, status: 'none', message: '' });
  }

  /** The id of the open project. One that has none yet gets it now. */
  identify(): Promise<string> {
    if (this.state.id !== null) {
      return Promise.resolve(this.state.id);
    }
    if (!this.own) {
      return Promise.reject(new Error('This project has not been saved yet'));
    }
    return (this.naming ??= this.own.reserve(this.state.name).then(
      (id) => {
        this.state.id = id;
        return id;
      },
      (e) => {
        this.naming = null;
        throw e;
      },
    ));
  }

  /** Treat what is on screen as the starting point, with nothing to save yet. */
  settle(): void {
    this.saved = this.document.committed;
    if (this.state.status !== 'none') {
      this.state.status = 'saved';
    }
  }

  private changed(): void {
    if (!this.store || this.saved === null || !this.unsaved) {
      return;
    }
    if (this.state.status !== 'conflict' && this.state.status !== 'saving') {
      this.state.status = 'unsaved';
    }
    if (this.options.recover !== false) {
      clearTimeout(this.draftTimer);
      this.draftTimer = setTimeout(() => void this.draft(), 800);
    }
    this.schedule();
  }

  private schedule(delay = this.options.autosave): void {
    clearTimeout(this.timer);
    // A project nobody has named yet is saved by hand the first time, so opening the editor never makes stray projects.
    if (delay === false || (this.state.id === null && !this.own) || this.state.status === 'conflict') {
      return;
    }
    this.timer = setTimeout(() => void this.save().catch(() => {}), (delay ?? (this.own ? 0.6 : 2)) * 1000);
  }

  private async draft(): Promise<void> {
    if (this.unsaved) {
      await drafts.put(this.key, {
        scene: await this.document.saveToString(),
        name: this.state.name,
        at: Date.now(),
        version: this.version,
      });
    }
  }

  async open(id: string): Promise<void> {
    if (!this.store) {
      throw new Error('No project storage is connected');
    }
    const turn = ++this.opening;
    await this.flush();
    const file = await this.store.load(id);
    if (turn !== this.opening) {
      return;
    }
    await this.show(file);
    const draft = this.options.recover === false ? null : await drafts.get(this.key);
    if (
      draft &&
      turn === this.opening &&
      draft.scene !== file.scene &&
      Date.now() - draft.at < 30 * 864e5 &&
      !(file.updatedAt && Date.parse(file.updatedAt) > draft.at)
    ) {
      this.events.recovered(draft, async () => {
        await this.replace(draft.scene);
      });
    }
  }

  private async show(file: ProjectFile): Promise<void> {
    this.leave();
    this.saved = null;
    await this.document.loadFromString(file.scene);
    Object.assign(this.state, { id: file.id, name: file.name, status: 'saved', message: '' });
    this.version = file.version;
    this.saved = this.document.committed;
    this.quiet = Date.now() + 2500;
    this.naming = null;
    this.events.opened();
    if (this.live) {
      await this.join().catch((e) =>
        this.events.error(new Error(`Live editing is off: ${(e as Error).message}`)),
      );
    }
  }

  /** Swap in another scene as an edit of its own, so undo brings the current one back and others receive it. */
  async replace(scene: string): Promise<void> {
    await this.document.replaceWithString(scene);
  }

  /** Start something new. It gets an id with the first save. */
  begin(name = 'Untitled'): void {
    this.leave();
    Object.assign(this.state, { id: null, name, status: 'saved', message: '' });
    this.pictured = 0;
    this.version = undefined;
    this.naming = null;
    this.quiet = Date.now() + 2500;
    this.saved = this.document.committed;
  }

  async rename(name: string): Promise<void> {
    this.state.name = name.trim() || 'Untitled';
    if (this.state.id !== null) {
      await this.save(true);
    }
  }

  save(force = false): Promise<void> {
    if (!this.store) {
      return Promise.reject(new Error('No project storage is connected'));
    }
    const next = (this.saving ?? Promise.resolve()).catch(() => {}).then(() => this.write(force));
    this.saving = next;
    void next
      .catch(() => {})
      .then(() => {
        if (this.saving === next) {
          this.saving = null;
        }
      });
    return next;
  }

  private async write(force: boolean): Promise<void> {
    clearTimeout(this.timer);
    this.document.addUndoStep();
    if (!force && this.state.id !== null && !this.unsaved) {
      return;
    }
    const began = this.key;
    if (this.own) {
      await this.identify();
    }
    const at = this.document.committed;
    const scene = await this.document.saveToString();
    const draft = began;
    const turn = this.opening;
    const thumb =
      this.own?.picture && Date.now() - this.pictured > 15000
        ? await this.own.picture().catch(() => null)
        : null;
    if (thumb) {
      this.pictured = Date.now();
    }
    this.state.status = 'saving';
    try {
      const r = await this.store!.save({
        ...(this.state.id !== null ? { id: this.state.id } : {}),
        name: this.state.name,
        scene,
        ...(this.version !== undefined ? { version: this.version } : {}),
        ...(thumb ? { thumb } : {}),
      });
      if (turn !== this.opening) {
        return;
      }
      const fresh = this.state.id === null;
      this.version = r.version;
      this.saved = at;
      this.state.id = r.id;
      this.state.message = '';
      this.state.status = this.unsaved ? 'unsaved' : 'saved';
      if (this.unsaved) {
        this.schedule();
      } else {
        clearTimeout(this.draftTimer);
        void drafts.drop(draft);
      }
      if (fresh && this.live) {
        await this.join().catch(() => {});
      }
    } catch (e) {
      const { code, message } = e as { code?: string; message: string };
      if (code === 'conflict' && this.session) {
        // Everyone already has everyone's edits, so the newest save simply builds on the last one.
        this.version = (await this.store!.load(this.state.id!)).version;
        this.state.status = 'unsaved';
        this.schedule(0.5 + Math.random());
        return;
      }
      this.state.message = message;
      this.state.status = code === 'conflict' ? 'conflict' : 'failed';
      void this.draft();
      if (code === 'conflict') {
        this.events.conflict();
      } else {
        this.schedule(15);
      }
      throw e;
    }
  }

  /** After a conflict: keep this version, or take the one that was saved elsewhere. */
  async resolve(keep: 'mine' | 'theirs'): Promise<void> {
    const latest = await this.store!.load(this.state.id!);
    if (keep === 'theirs') {
      await this.show(latest);
      await drafts.drop(this.key);
      return;
    }
    this.version = latest.version;
    this.state.status = 'unsaved';
    await this.save(true);
  }

  /** Save what is still waiting. */
  async flush(): Promise<void> {
    if (
      this.unsaved &&
      (this.state.id !== null || this.own) &&
      this.options.autosave !== false &&
      this.state.status !== 'conflict'
    ) {
      await this.save().catch(() => {});
    }
  }

  async list(): Promise<ProjectInfo[]> {
    return (await this.store?.list?.()) ?? [];
  }

  async versions(): Promise<{ id: string; createdAt: string; label?: string }[]> {
    return this.state.id === null ? [] : ((await this.store?.versions?.(this.state.id)) ?? []);
  }

  async restore(version: string): Promise<void> {
    const v = await this.store!.loadVersion!(this.state.id!, version);
    await this.replace(v.scene);
  }

  private async join(): Promise<void> {
    const id = this.state.id!;
    const session = await this.live!(id, (people) => {
      this.state.people = people;
    });
    if (this.state.id !== id) {
      session.close();
      return;
    }
    this.session = session;
    session.start();
  }

  private leave(): void {
    this.session?.close();
    this.session = null;
    this.state.people = [];
  }

  dispose(): void {
    this.opening++;
    this.leave();
    clearTimeout(this.timer);
    clearTimeout(this.draftTimer);
    for (const f of this.off) {
      f();
    }
  }
}
