import { shallowReactive } from 'vue';
import { placesOf } from '../../features/projects/places-of';
import type { Place } from '../../storage/places';
import type { ProjectInfo } from '../../storage/storage';
import type { Suite } from './index';

export interface Recent {
  app: string;
  place: string;
  project: ProjectInfo;
}
const MOST = 12;

/** The latest projects of all editors, for the front page. */
export class Recents {
  readonly state = shallowReactive<{ list: Recent[] }>({ list: [] });
  private places: Map<string, Promise<Place[]>> | null = null;
  private serial = 0;
  constructor(private readonly suite: Suite) {}

  /** Places that need a click first, such as a folder, are left to the editor itself. */
  async look(): Promise<void> {
    const mine = ++this.serial;
    this.places ??= new Map(
      this.suite.apps.map((app) => [
        app.id,
        placesOf(this.suite.settings(app).places, app.id).then((all) =>
          Promise.all(
            all.map(async (p) => ((await p.access?.().catch(() => 'none')) ?? 'ready') === 'ready' && p),
          ).then((l) => l.filter((p) => p !== false)),
        ),
      ]),
    );
    const found = await Promise.all(
      [...this.places].map(async ([app, places]) =>
        Promise.all(
          (await places.catch(() => [])).map(async (p) =>
            (await p.list().catch(() => [])).map((project) => ({ app, place: p.id, project })),
          ),
        ),
      ),
    );
    if (mine === this.serial) {
      this.state.list = found
        .flat(2)
        .sort((a, b) => (b.project.updatedAt ?? '').localeCompare(a.project.updatedAt ?? ''))
        .slice(0, MOST);
    }
  }

  dispose(): void {
    this.serial++;
  }
}
