import type { PlacesConfig } from '../../editor/api/types';
import { browserPlace, folderPlace, type Place, s3Place } from '../../storage/places';

const given = <T>(v: boolean | T | undefined): T | undefined =>
  typeof v === 'object' ? (v as T) : undefined;

/** The places of a configuration that work on this page. `product` keeps the projects of one kind of editor apart. */
export async function placesOf(c: PlacesConfig = {}, product: string): Promise<Place[]> {
  const kind = product === 'video' ? {} : { kind: product };
  const places = [
    ...(c.browser ? [browserPlace({ ...kind, ...given(c.browser) })] : []),
    ...(c.folder ? [folderPlace({ ...kind, ...given(c.folder) })] : []),
    ...(c.s3 ? [s3Place(c.s3)] : []),
    ...(c.own ?? []),
  ];
  const works = await Promise.all(
    places.map((p) =>
      Promise.resolve()
        .then(() => p.available())
        .catch(() => false),
    ),
  );
  return places.filter((_, i) => works[i]);
}
