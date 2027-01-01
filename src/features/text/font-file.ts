/** What a font file says about itself. Compressed files (.woff2) are judged by their name. */
export interface FontInfo {
  family: string;
  subFamily: string;
  weight: string;
  style: 'normal' | 'italic';
}
const STEPS = [
  [150, 'thin'],
  [250, 'extraLight'],
  [350, 'light'],
  [450, 'normal'],
  [550, 'medium'],
  [650, 'semiBold'],
  [750, 'bold'],
  [850, 'extraBold'],
  [Infinity, 'heavy'],
] as const;
export async function readFont(file: File): Promise<FontInfo> {
  try {
    const info = tables(new DataView(await file.arrayBuffer()));
    if (info) {
      return info;
    }
  } catch {
    /* Not a layout this reads. */
  }
  return byName(file.name);
}
function tables(d: DataView): FontInfo | null {
  const kind = d.getUint32(0);
  if (kind !== 0x00010000 && kind !== 0x4f54544f && kind !== 0x74727565) {
    return null;
  }
  const find = (tag: string): number | null => {
    for (let i = 0, n = d.getUint16(4); i < n; i++) {
      const at = 12 + i * 16;
      if ([0, 1, 2, 3].every((k) => d.getUint8(at + k) === tag.charCodeAt(k))) {
        return d.getUint32(at + 8);
      }
    }
    return null;
  };
  const name = find('name');
  const os2 = find('OS/2');
  if (name === null) {
    return null;
  }
  const strings = new Map<number, string>();
  const base = name + d.getUint16(name + 4);
  for (let i = 0, n = d.getUint16(name + 2); i < n; i++) {
    const at = name + 6 + i * 12;
    const platform = d.getUint16(at);
    const language = d.getUint16(at + 4);
    const id = d.getUint16(at + 6);
    const length = d.getUint16(at + 8);
    const from = base + d.getUint16(at + 10);
    if (
      ![1, 2, 16, 17].includes(id) ||
      (platform === 3 && language !== 0x409) ||
      (platform !== 3 && strings.has(id))
    ) {
      continue;
    }
    let s = '';
    if (platform === 1) {
      for (let k = 0; k < length; k++) {
        s += String.fromCharCode(d.getUint8(from + k));
      }
    } else {
      for (let k = 0; k + 1 < length; k += 2) {
        s += String.fromCharCode(d.getUint16(from + k));
      }
    }
    strings.set(id, s);
  }
  const family = strings.get(16) ?? strings.get(1);
  if (!family) {
    return null;
  }
  const weight = os2 === null ? 400 : d.getUint16(os2 + 4);
  const italic = os2 !== null && (d.getUint16(os2 + 62) & 1) === 1;
  return {
    family,
    subFamily: strings.get(17) ?? strings.get(2) ?? 'Regular',
    weight: STEPS.find(([most]) => weight < most)![1],
    style: italic ? 'italic' : 'normal',
  };
}
/** "Work Sans-SemiBoldItalic.woff2" */
function byName(file: string): FontInfo {
  const base = file.replace(/\.[^.]+$/, '');
  const cut = base.search(
    /[-_ ](thin|hairline|extra-?light|ultra-?light|light|regular|normal|book|medium|semi-?bold|demi-?bold|bold|extra-?bold|ultra-?bold|black|heavy|italic|oblique|variable)/i,
  );
  const sub = cut < 0 ? 'Regular' : base.slice(cut + 1);
  const s = sub.toLowerCase().replace(/[-_ ]/g, '');
  const weight =
    (
      [
        [/thin|hairline/, 'thin'],
        [/(extra|ultra)light/, 'extraLight'],
        [/light/, 'light'],
        [/medium/, 'medium'],
        [/(semi|demi)bold/, 'semiBold'],
        [/(extra|ultra)bold/, 'extraBold'],
        [/bold/, 'bold'],
        [/black|heavy/, 'heavy'],
      ] as const
    ).find(([r]) => r.test(s))?.[1] ?? 'normal';
  return {
    family: (cut < 0 ? base : base.slice(0, cut)).replace(/[_-]+/g, ' ').trim() || 'Font',
    subFamily: sub,
    weight,
    style: /italic|oblique/.test(s) ? 'italic' : 'normal',
  };
}
