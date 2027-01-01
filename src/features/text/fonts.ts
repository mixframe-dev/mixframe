import type { Mixframe } from '../../editor/sdk';
import { readFont } from './font-file';

/** Fonts the person adds: kept like other uploads, and remembered with the text that uses them. */
export async function addFont(
  sdk: Mixframe,
  files?: File[],
): Promise<{
  name: string;
  fonts: { uri: string; weight: string; style: 'normal' | 'italic'; subFamily: string }[];
} | null> {
  const picked = files ?? (await sdk.utils.pickFiles('.ttf,.otf,.woff,.woff2'));
  if (!picked.length) {
    return null;
  }
  const fonts = await Promise.all(
    picked.map(async (f) => {
      const uri = sdk.storage
        ? (
            await sdk.storage.upload(f, {
              signal: new AbortController().signal,
              progress: () => {},
              kind: 'file',
            })
          ).uri
        : URL.createObjectURL(f);
      await new FontFace('nle-check', `url("${sdk.engine.editor.getAbsoluteURI(uri)}")`).load().catch(() => {
        throw new Error(`${f.name} is not a font this browser can read`);
      });
      return { uri, ...(await readFont(f)) };
    }),
  );
  const face = { name: fonts[0]!.family, fonts: fonts.map(({ family: _, ...x }) => x) };
  const all = sdk.ui.getGlobalStateValue<(typeof face)[]>('typefaces', []);
  sdk.ui.setGlobalStateValue('typefaces', [...all.filter((x) => x.name !== face.name), face]);
  return face;
}
