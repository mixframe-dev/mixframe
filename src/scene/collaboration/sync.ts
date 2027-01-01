/** Edits from several people, merged field by field. The latest write to a field wins, on every screen alike. */
import { diff, type DocumentPatch } from '../document/patch';
import type { Store } from '../document/store';
import type { SceneState, Unsubscribe } from '../document/types';
import type { SyncMessage } from './collaboration';

type Stamp = [clock: number, from: string];
const later = (a: Stamp, b: Stamp | undefined): boolean =>
  !b || a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

export class Sync {
  private clock = 0;
  private stamps = new Map<string, Stamp>();
  private sent: SceneState;
  private off: Unsubscribe;
  constructor(
    private readonly store: Store,
    private readonly self: string,
    private readonly send: (m: SyncMessage) => void,
  ) {
    store.seedIds();
    this.sent = store.committed;
    this.off = store.on('history', () => this.push());
  }

  private push(): void {
    const patch = diff(this.sent, this.store.committed);
    this.sent = this.store.committed;
    if (!patch) {
      return;
    }
    const stamp: Stamp = [++this.clock, this.self];
    this.filter(patch, () => stamp, true);
    this.send({ from: this.self, clock: stamp[0], patch });
  }

  /** Ask whoever is here for edits that aren't saved yet. */
  hello(): void {
    this.send({ from: this.self, clock: this.clock, hello: true });
  }

  private merge(patch: DocumentPatch): void {
    this.store.absorb(patch);
    this.sent = this.store.committed;
  }

  receive(m: SyncMessage): void {
    if (m.from === this.self) {
      return;
    }
    this.push();
    this.clock = Math.max(this.clock, m.clock);
    if ('hello' in m) {
      this.send({
        from: this.self,
        clock: this.clock,
        to: m.from,
        state: this.store.committed,
        stamps: [...this.stamps],
      });
      return;
    }
    if ('state' in m) {
      if (m.to !== this.self) {
        return;
      }
      // Take what someone changed since the last save, field by field, wherever theirs is newer.
      const theirs = new Map(m.stamps);
      const patch = diff(this.store.committed, m.state);
      if (patch) {
        this.merge(this.filter(patch, (key) => theirs.get(key), false));
      }
      return;
    }
    this.merge(this.filter(m.patch, () => [m.clock, m.from], false));
  }

  /** Keep only the fields that are newer than what this side already has. */
  private filter(
    patch: DocumentPatch,
    stampOf: (key: string) => Stamp | undefined,
    mine: boolean,
  ): DocumentPatch {
    const take = (key: string): boolean => {
      const stamp = stampOf(key);
      if (!stamp || (!mine && !later(stamp, this.stamps.get(key)))) {
        return false;
      }
      this.stamps.set(key, stamp);
      return true;
    };
    const blocks: DocumentPatch['blocks'] = {};
    for (const [id, p] of Object.entries(patch.blocks)) {
      if (p.create || p.remove) {
        if (take(`${id}.life`)) {
          blocks[Number(id)] = p;
        }
        continue;
      }
      blocks[Number(id)] = {
        ...(p.set
          ? { set: Object.fromEntries(Object.entries(p.set).filter(([f]) => take(`${id}.${f}`))) }
          : {}),
        ...(p.maps
          ? {
              maps: Object.fromEntries(
                Object.entries(p.maps).map(([f, m]) => [
                  f,
                  Object.fromEntries(Object.entries(m).filter(([k]) => take(`${id}.${f}.${k}`))),
                ]),
              ),
            }
          : {}),
        ...(p.drop
          ? {
              drop: Object.fromEntries(
                Object.entries(p.drop).map(([f, keys]) => [f, keys.filter((k) => take(`${id}.${f}.${k}`))]),
              ),
            }
          : {}),
      };
    }
    return {
      ...patch,
      blocks,
      ...(patch.variables
        ? {
            variables: Object.fromEntries(
              Object.entries(patch.variables).filter(([k]) => take(`variable.${k}`)),
            ),
          }
        : {}),
      ...(patch.markers && !take('markers') ? { markers: undefined } : {}),
    };
  }

  close(): void {
    this.off();
  }
}
