/**
 * What the closed models take. OpenAI and Google say which models there are, but not what each one accepts.
 * OpenRouter lists that for the models of most companies, for anyone to read without an account, so it is looked up there
 * whoever runs the model. Nothing but the lookup goes there.
 */
import { type Connection, get, type Purpose } from '../services/cloud-service';
import type { Field, Takes } from './model-inputs';

const AT = 'https://openrouter.ai/api/v1';
const seen = new Map<string, { at: number; list: Promise<any[]> }>();
const listed = (kind: 'images' | 'videos', s?: AbortSignal): Promise<any[]> => {
  const old = seen.get(kind);
  if (old && Date.now() - old.at < 300000) {
    return old.list;
  }
  const list = get(`${AT}/${kind}/models`, {} as Connection, s).then((d) => d.data as any[]);
  seen.set(kind, { at: Date.now(), list });
  list.catch(() => {
    if (seen.get(kind)?.list === list) {
      seen.delete(kind);
    }
  });
  return list;
};
/** For tests. */
export const forget = (): void => seen.clear();
const wide = (r: string): number => {
  const [w, h] = r.split(':').map(Number) as [number, number];
  return w / h;
};
/** One value is no choice. Without a default the first one is what the service would take. */
const pick = (name: string, values: string[] | null | undefined): Field[] =>
  values && values.length > 1
    ? [{ name, kind: 'text', choices: values, default: values.includes('auto') ? 'auto' : values[0]! }]
    : [];
const shapes = (values: string[] | null | undefined): Field[] => {
  const l = (values ?? []).filter((r) => /^\d+:\d+$/.test(r)).sort((a, b) => wide(b) - wide(a));
  return l.length ? [{ name: 'ratio', kind: 'text', choices: ['auto', ...l], default: 'auto' }] : [];
};
/** `company/model` as OpenRouter names it. Only the settings in `can` are offered: those the company's own address knows too. */
export async function fromCatalogue(
  id: string,
  purpose: Purpose,
  can: readonly string[],
  s?: AbortSignal,
): Promise<Takes | undefined> {
  const film = purpose === 'video' || purpose === 'videoFromImage';
  if (!film && purpose !== 'image' && purpose !== 'imageEdit') {
    return undefined;
  }
  const all = await listed(film ? 'videos' : 'images', s);
  const m = all.find((x) => x.id === id) ?? all.find((x) => x.id === id.replace(/-\d{4}-\d\d-\d\d$/, ''));
  if (!m) {
    return undefined;
  }
  const starts = purpose === 'videoFromImage' || purpose === 'imageEdit';
  const only = (l: Field[]): Field[] => l.filter((f) => can.includes(f.name));
  const base: Field[] = [
    { name: 'prompt', kind: 'text', required: purpose !== 'videoFromImage' },
    ...(starts ? [{ name: 'image', kind: 'image' as const, required: true }] : []),
  ];
  if (film) {
    const lengths = (m.supported_durations as number[] | null)?.map(Number).filter((n) => n > 0);
    return {
      by: 'openrouter',
      at: m.id,
      fields: [
        ...base,
        ...only([
          ...(starts && m.supported_frame_images?.includes('last_frame')
            ? [{ name: 'last', kind: 'image' as const }]
            : []),
        ]),
        lengths?.length
          ? { name: 'duration', kind: 'integer', choices: lengths }
          : { name: 'duration', kind: 'number', minimum: 1, maximum: 60, default: 5 },
        ...only([
          ...(starts ? [] : shapes(m.supported_aspect_ratios)),
          ...pick('resolution', m.supported_resolutions),
          ...pick('quality', m.supported_qualities),
        ]),
      ],
    };
  }
  const p = m.supported_parameters ?? {};
  const of = (k: string): string[] | undefined => (p[k]?.type === 'enum' ? p[k].values : undefined);
  const images = (p.input_references?.max ?? 0) - (starts ? 1 : 0);
  return {
    by: 'openrouter',
    at: m.id,
    fields: [
      ...base,
      ...(images > 0 ? [{ name: 'references', kind: 'image' as const, list: true, most: images }] : []),
      ...only([
        ...shapes(of('aspect_ratio')),
        ...pick('resolution', of('resolution')),
        ...pick('quality', of('quality')),
        ...pick('background', of('background')),
      ]),
    ],
  };
}
