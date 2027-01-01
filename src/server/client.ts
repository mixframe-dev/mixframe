/** Connect the page to a backend made with `@mixframe/sdk/server`. */
import { failure, headersOf, type HeadersSource } from '../core/http';
import type { Provider, ProviderMap } from '../ai/providers';
import type { Manifest } from './server';
import { openProjects, openStorage, type ProjectStore, type Storage } from '../storage/storage';

/** Ask the backend what it offers and return the matching configuration: `Mixframe.create(el, { ...(await connectBackend('/api/editor')) })`. */
export async function connectBackend(
  url: string,
  o: { headers?: HeadersSource } = {},
): Promise<{
  render?: { endpoint: string; headers?: HeadersSource };
  providers: ProviderMap;
  storage?: Storage;
  projects?: ProjectStore;
}> {
  const root = url.replace(/\/$/, '');
  const r = await fetch(`${root}/manifest`, { headers: await headersOf(o.headers) });
  if (!r.ok) {
    throw await failure(r);
  }
  const m = (await r.json()) as Manifest;
  const provider = (type: string, { estimates, ...p }: Manifest['providers'][string][number]): Provider => ({
    ...(p as Provider),
    endpoint: `${root}/run`,
    headers: o.headers,
    ...(estimates
      ? {
          estimate: async (input: unknown) => {
            const e = await fetch(`${root}/estimate`, {
              method: 'POST',
              headers: { 'content-type': 'application/json', ...(await headersOf(o.headers)) },
              body: JSON.stringify({ type, provider: p.id, input }),
            });
            return e.ok ? (await e.json()).cost : null;
          },
        }
      : {}),
  });
  let storage: Storage | undefined;
  let projects: ProjectStore | undefined;
  if (m.storage) {
    storage = { ...openStorage({ endpoint: `${root}/storage`, headers: o.headers }) };
    if (!m.storage.import) {
      delete storage.import;
    }
  }
  if (m.projects) {
    projects = openProjects({ endpoint: `${root}/projects`, headers: o.headers });
    if (!m.projects.list) {
      delete projects.list;
    }
    if (!m.projects.versions) {
      delete projects.versions;
      delete projects.loadVersion;
    }
    if (!m.projects.remove) {
      delete projects.remove;
    }
  }
  return {
    ...(m.render
      ? { render: { endpoint: `${root}/run`, ...(o.headers ? { headers: o.headers } : {}) } }
      : {}),
    providers: Object.fromEntries(
      Object.entries(m.providers).map(([type, list]) => [type, list.map((p) => provider(type, p))]),
    ),
    ...(storage ? { storage } : {}),
    ...(projects ? { projects } : {}),
  };
}
