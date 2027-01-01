/**
 * Which models to offer first, for each service and purpose. `models.json` holds the list, best first.
 * Edit that file, or give a list of your own with the `models` option.
 */
import type { CloudId, CloudModel, Purpose } from '../services/cloud-service';
import type { Changes } from './model-inputs';
import given from './models.json';

export interface RecommendedModel {
  id: string;
  /** Default: the id. */
  label?: string;
  /** What sets it apart, in a few words. */
  note?: string;
  /** Speech: what it can sound like. */
  voices?: string[];
  /** What it takes besides the usual, by name. Only used when the model can't be asked: `{ "duration": { "kind": "integer", "choices": [5, 10] } }`. */
  fields?: Changes;
  /** Corrections to what the model says about itself, by name. Null takes a setting away. */
  fix?: Changes;
  /** The day the service stops running it, as YYYY-MM-DD. From then on it isn't offered. */
  until?: string;
  /** Not run by the service yet, as far as we know. It appears once the service says it does. */
  soon?: boolean;
}
/** Models for one purpose. With `only`, nothing else the service has is offered. */
export type Recommended = RecommendedModel[] | { only?: boolean; models: RecommendedModel[] };
export interface ModelRegistry {
  /** The day someone last went through it. */
  updated?: string;
  services: Partial<Record<CloudId, Partial<Record<Purpose, Recommended>>>>;
}

/** The list that comes with the editor. */
export const MODELS = given as ModelRegistry;
/** Yours over ours: a purpose you name replaces that purpose, and the rest stays. */
export function mergeModels(yours?: ModelRegistry | ((ours: ModelRegistry) => ModelRegistry)): ModelRegistry {
  if (!yours) {
    return MODELS;
  }
  if (typeof yours === 'function') {
    return yours(structuredClone(MODELS));
  }
  if (!yours.services || typeof yours.services !== 'object') {
    throw new TypeError('`models` needs `services`, as in models.json');
  }
  const services = { ...MODELS.services };
  for (const [id, purposes] of Object.entries(yours.services) as [CloudId, object][]) {
    services[id] = { ...services[id], ...purposes };
  }
  return { ...MODELS, ...yours, services };
}
export function recommended(
  r: ModelRegistry,
  service: CloudId,
  purpose: Purpose,
  today = new Date(),
): { only: boolean; models: (CloudModel & { soon?: boolean })[] } {
  const x = r.services[service]?.[purpose];
  const l = !x ? [] : Array.isArray(x) ? x : x.models;
  return {
    only: !!x && !Array.isArray(x) && !!x.only,
    models: l
      .filter((m) => !m.until || today < new Date(m.until))
      .map(({ until: _, ...m }) => ({ ...m, label: m.label ?? m.id, recommended: true })),
  };
}
