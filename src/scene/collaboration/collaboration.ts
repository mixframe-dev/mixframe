/** Several people editing one scene at the same time. */
import type { LiveSession, Person } from '../../storage/live';
import type { DocumentPatch } from '../document/patch';
import type { SceneState } from '../document/types';
import type { SceneEngine } from '../engine';
import { Sync } from './sync';

export type { Person };
/** Pass these along untouched. `hello` asks for the current state; `state` answers one person. */
export type SyncMessage = { from: string; clock: number } & (
  | { patch: DocumentPatch }
  | { hello: true }
  | { to: string; state: SceneState; stamps: [string, [number, string]][] }
);
export interface Collaboration {
  /** Join a project. Deliver every message from others, in the order each person sent them. */
  connect(
    projectId: string,
    o: {
      self: Person;
      receive(message: SyncMessage): void;
      people(list: (Person & { time?: number; selection?: number[] })[]): void;
    },
  ): Promise<{
    send(message: SyncMessage): void;
    presence?(state: { time: number; selection: number[] }): void;
    close(): void;
  }>;
}

/** Joins a project and keeps the scene the same for everyone in it. */
export const joinScene =
  (engine: SceneEngine, collaboration: Collaboration, self: Person): LiveSession =>
  async (id, onPeople) => {
    let sync: Sync | null = null;
    const waiting: SyncMessage[] = [];
    const room = await collaboration.connect(id, {
      self,
      receive: (m) => {
        if (sync) {
          sync.receive(m);
        } else {
          waiting.push(m);
        }
      },
      people: (list) => onPeople(list.filter((p) => p.id !== self.id)),
    });
    const tell = (): void => {
      const page = engine.scene.getCurrentPage();
      if (page !== null) {
        room.presence?.({
          time: engine.block.getPlaybackTime(page),
          selection: engine.block.findAllSelected(),
        });
      }
    };
    let queued: ReturnType<typeof setTimeout> | undefined;
    const soon = (): void => {
      queued ??= setTimeout(() => {
        queued = undefined;
        tell();
      }, 120);
    };
    const off: (() => void)[] = [];
    return {
      start() {
        const tag = Math.random().toString(36).slice(2, 8);
        sync = new Sync(engine.store, `${self.id}/${tag}`, (m) => room.send(m));
        waiting.forEach((m) => sync!.receive(m));
        sync.hello();
        off.push(engine.store.on('selection', soon), engine.store.on('time', soon));
        tell();
      },
      close() {
        off.forEach((f) => f());
        clearTimeout(queued);
        sync?.close();
        room.close();
      },
    };
  };
