/** Every action, by name, with typed inputs. Buttons, shortcuts, plugins, the assistant and outside agents all go through here. */
import type { EditableDocument, Unsubscribe } from './document';

export interface ParamSchema {
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: unknown[];
  items?: ParamSchema;
  properties?: Record<string, ParamSchema>;
  required?: string[];
  minimum?: number;
  maximum?: number;
  default?: unknown;
}
/** What a command gets. Each kind of document adds its own API to this. */
export interface CommandContext {
  document: EditableDocument;
  signal?: AbortSignal;
}
export interface Command<P = any, C extends CommandContext = any> {
  /** `area.verb`, such as `clip.split`. */
  id: string;
  title: string;
  description?: string;
  category?: string;
  params?: Record<string, ParamSchema & { required?: any }>;
  /** Names of the params that must be given. */
  required?: string[];
  /** False, or a reason, when it can't run now. */
  enabled?(context: C, params?: Record<string, unknown>): boolean | string;
  run(params: P, context: C): unknown;
  /** Doesn't change the document. */
  readOnly?: boolean;
  /** Leave out of the command palette. */
  hidden?: boolean;
  shortcut?: string;
}
export type CommandInfo = Omit<Command, 'run' | 'enabled'> & { enabled: boolean; reason?: string };

export class CommandError extends Error {
  constructor(
    message: string,
    readonly code: 'unknown' | 'params' | 'disabled' | 'denied',
  ) {
    super(message);
    this.name = 'CommandError';
  }
}
export function checkParams(value: unknown, s: ParamSchema, name: string): void {
  const fail = (what: string): never => {
    throw new CommandError(`${name} ${what}`, 'params');
  };
  if (s.enum && !s.enum.includes(value)) {
    fail(`must be one of: ${s.enum.join(', ')}`);
  }
  switch (s.type) {
    case 'number':
    case 'integer':
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        (s.type === 'integer' && !Number.isInteger(value))
      ) {
        fail(`must be ${s.type === 'integer' ? 'a whole' : 'a'} number`);
      }
      if (s.minimum !== undefined && (value as number) < s.minimum) {
        fail(`can't be below ${s.minimum}`);
      }
      if (s.maximum !== undefined && (value as number) > s.maximum) {
        fail(`can't be above ${s.maximum}`);
      }
      break;
    case 'string':
    case 'boolean':
      if (typeof value !== s.type) {
        fail(`must be a ${s.type}`);
      }
      break;
    case 'array':
      if (!Array.isArray(value)) {
        fail('must be a list');
      } else if (s.items) {
        value.forEach((v, i) => checkParams(v, s.items!, `${name}[${i}]`));
      }
      break;
    case 'object':
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        fail('must be an object');
      }
      for (const k of s.required ?? []) {
        if (!(k in (value as object))) {
          fail(`needs ${k}`);
        }
      }
      for (const [k, v] of Object.entries(value as object)) {
        if (s.properties?.[k]) {
          checkParams(v, s.properties[k], `${name}.${k}`);
        }
      }
      break;
  }
}
export class Commands<C extends CommandContext = CommandContext> {
  private map = new Map<string, Command>();
  private listeners = new Set<(e: { id: string; params: unknown }) => void>();
  private depth = 0;
  /** Set by the host's `auth.can`. */
  allow: (id: string) => boolean = () => true;
  constructor(readonly context: C) {}

  register(c: Command | Command[]): Unsubscribe {
    const added = [c].flat();
    const before = added.map((x) => this.map.get(x.id));
    for (const x of added) {
      if (!/^[\w-]+(\.[\w-]+)*$/.test(x.id)) {
        throw new TypeError(`"${x.id}" is not a valid command id`);
      }
      this.map.set(x.id, x);
    }
    return () =>
      added.forEach((x, i) => {
        if (this.map.get(x.id) !== x) {
          return;
        }
        const b = before[i];
        if (b) {
          this.map.set(x.id, b);
        } else {
          this.map.delete(x.id);
        }
      });
  }

  has(id: string): boolean {
    return this.map.has(id);
  }

  private state(c: Command, params: Record<string, unknown> = {}): { enabled: boolean; reason?: string } {
    if (!this.allow(c.id)) {
      return { enabled: false, reason: 'You don’t have access to this' };
    }
    try {
      const e = c.enabled?.(this.context, params) ?? true;
      return e === true
        ? { enabled: true }
        : { enabled: false, ...(typeof e === 'string' ? { reason: e } : {}) };
    } catch {
      return { enabled: false };
    }
  }

  get(id: string): CommandInfo | undefined {
    const c = this.map.get(id);
    if (!c) {
      return undefined;
    }
    const { run: _, enabled: __, ...info } = c;
    return { ...info, ...this.state(c) };
  }

  list(filter?: string): CommandInfo[] {
    const q = filter?.toLowerCase();
    return [...this.map.values()]
      .filter(
        (c) =>
          this.allow(c.id) && (!q || `${c.id} ${c.title} ${c.description ?? ''}`.toLowerCase().includes(q)),
      )
      .map((c) => this.get(c.id)!);
  }

  /** Run by name. The changes become one undo step, unless another command is running this one. */
  async run<T = any>(id: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    const c = this.map.get(id);
    if (!c) {
      throw new CommandError(`There is no command called "${id}"`, 'unknown');
    }
    if (!this.allow(id)) {
      throw new CommandError(`You don’t have access to "${c.title}"`, 'denied');
    }
    for (const k of c.required ?? []) {
      if (params[k] === undefined) {
        throw new CommandError(`${id} needs ${k}`, 'params');
      }
    }
    for (const [k, v] of Object.entries(params)) {
      const s = c.params?.[k];
      if (c.params && !s) {
        throw new CommandError(
          `${id} has no "${k}". It takes: ${Object.keys(c.params).join(', ') || 'nothing'}`,
          'params',
        );
      }
      if (s && v !== undefined) {
        checkParams(v, s, k);
      }
    }
    const s = this.state(c, params);
    if (!s.enabled) {
      throw new CommandError(s.reason ?? `"${c.title}" isn’t available right now`, 'disabled');
    }
    const withDefaults = {
      ...Object.fromEntries(
        Object.entries(c.params ?? {})
          .filter(([, d]) => d.default !== undefined)
          .map(([k, d]) => [k, d.default]),
      ),
      ...params,
    };
    this.depth++;
    let locked: string | null = null;
    const heed = this.context.document.on('locked', (x) => {
      locked = String(x);
    });
    const refuse = (): void => {
      if (locked !== null) {
        throw new CommandError('This part of the template is locked', 'denied');
      }
    };
    const { document } = this.context;
    const before = document.mark();
    const version = document.version;
    let pending: unknown;
    // A command that fails halfway takes its half back.
    try {
      pending = c.run(withDefaults, { ...this.context, signal });
    } catch (e) {
      this.depth--;
      heed();
      if (document.version !== version) {
        document.rollback(before);
      }
      throw e;
    }
    // Before the event loop turns, nobody else can have changed anything, so a promise that fails by then takes its half back too.
    let alone = true;
    const turn = setTimeout(() => {
      alone = false;
    });
    try {
      const result = await pending;
      if (this.depth === 1 && !c.readOnly) {
        document.addUndoStep();
      }
      refuse();
      return result as T;
    } catch (e) {
      if (alone && document.version !== version) {
        document.rollback(before);
      }
      throw e;
    } finally {
      clearTimeout(turn);
      heed();
      this.depth--;
      for (const f of [...this.listeners]) {
        f({ id, params });
      }
    }
  }

  onRun(fn: (e: { id: string; params: unknown }) => void): Unsubscribe {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
}
