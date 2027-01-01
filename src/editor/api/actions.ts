import { EngineError } from '../../core/errors';
import { glob } from './user-interface';

export class ActionsAPI {
  private actions = new Map<string, (...args: any[]) => unknown>();
  /** Runs a command by the same name when there is no action, so callers need only one of the two. @internal */
  command: (id: string, params?: unknown) => Promise<unknown> | null = () => null;

  register(id: string, action: (...args: any[]) => unknown): void {
    this.actions.set(id, action);
  }

  get(id: string): ((...args: any[]) => unknown) | undefined {
    return this.actions.get(id);
  }

  async run<T = any>(id: string, ...args: unknown[]): Promise<T> {
    const a = this.actions.get(id);
    if (!a) {
      const made = this.command(id, args[0]);
      if (made) {
        return (await made) as T;
      }
      throw new EngineError(`No action is registered as "${id}"`);
    }
    return (await a(...args)) as T;
  }

  list(options: { matcher?: string } = {}): string[] {
    const m = glob(options.matcher ?? '*');
    return [...this.actions.keys()].filter((k) => m.test(k));
  }
}
