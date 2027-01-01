/** Color grading data: curves, .cube files and ready-made looks. No drawing here. */
import { EngineError } from '../../core/errors';

export interface CurvePoint {
  x: number;
  y: number;
}
/** A smooth curve through points that never overshoots them (monotone cubic). `period` joins the ends. */
export function sampleCurve(
  points: readonly CurvePoint[],
  size: number,
  wrap = false,
  empty = 0.5,
): Float32Array {
  const out = new Float32Array(size);
  if (!points.length) {
    return out.fill(empty);
  }
  let p = [...points].sort((a, b) => a.x - b.x);
  if (wrap) {
    p = [...p.map((q) => ({ x: q.x - 1, y: q.y })), ...p, ...p.map((q) => ({ x: q.x + 1, y: q.y }))];
  }
  const n = p.length;
  if (n === 1) {
    return out.fill(p[0]!.y);
  }
  const d = p.slice(1).map((q, i) => (q.y - p[i]!.y) / Math.max(1e-6, q.x - p[i]!.x));
  const m = p.map((_, i) =>
    i === 0 ? d[0]! : i === n - 1 ? d[n - 2]! : d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2,
  );
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / d[i]!;
    const b = m[i + 1]! / d[i]!;
    const s = a * a + b * b;
    if (s > 9) {
      const k = 3 / Math.sqrt(s);
      m[i] = k * a * d[i]!;
      m[i + 1] = k * b * d[i]!;
    }
  }
  for (let j = 0, i = 0; j < size; j++) {
    const x = j / (size - 1);
    if (x <= p[0]!.x) {
      out[j] = p[0]!.y;
      continue;
    }
    if (x >= p[n - 1]!.x) {
      out[j] = p[n - 1]!.y;
      continue;
    }
    while (i < n - 2 && x > p[i + 1]!.x) {
      i++;
    }
    const a = p[i]!;
    const b = p[i + 1]!;
    const h = b.x - a.x;
    const t = (x - a.x) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    out[j] =
      (2 * t3 - 3 * t2 + 1) * a.y +
      (t3 - 2 * t2 + t) * h * m[i]! +
      (3 * t2 - 2 * t3) * b.y +
      (t3 - t2) * h * m[i + 1]!;
  }
  return out;
}

export interface Lut {
  title: string;
  /** Entries per side; a 1D table has one row per channel value. */
  size: number;
  dimensions: 1 | 3;
  min: [number, number, number];
  max: [number, number, number];
  /** RGBA floats, red fastest. */
  data: Float32Array;
}
/** Reads an Adobe/Resolve `.cube` file, 1D or 3D. */
export function parseCube(source: string): Lut {
  let size = 0;
  let dimensions: 1 | 3 = 3;
  let title = '';
  let at = 0;
  let data = new Float32Array(0);
  const min: [number, number, number] = [0, 0, 0];
  const max: [number, number, number] = [1, 1, 1];
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    if (/^[-+.\d]/.test(line)) {
      const v = line.split(/\s+/).map(Number);
      if (!size) {
        throw new EngineError('This .cube file has values before its size');
      }
      if (v.length < 3 || v.some((n) => !Number.isFinite(n))) {
        throw new EngineError(`This .cube file has a line that is not three numbers: ${line.slice(0, 40)}`);
      }
      if (at < data.length) {
        data.set([v[0]!, v[1]!, v[2]!, 1], at);
      }
      at += 4;
      continue;
    }
    const [word, ...rest] = line.split(/\s+/);
    const n = rest.map(Number);
    if (word === 'TITLE') {
      title = line.slice(5).trim().replace(/^"|"$/g, '');
    } else if (word === 'LUT_3D_SIZE' || word === 'LUT_1D_SIZE') {
      dimensions = word === 'LUT_3D_SIZE' ? 3 : 1;
      size = n[0]!;
      if (!(size >= 2 && size <= (dimensions === 3 ? 129 : 65536))) {
        throw new EngineError(`This .cube file has a size that can't be used: ${rest[0]}`);
      }
      data = new Float32Array((dimensions === 3 ? size ** 3 : size) * 4);
    } else if (word === 'DOMAIN_MIN') {
      n.slice(0, 3).forEach((x, i) => {
        min[i] = x;
      });
    } else if (word === 'DOMAIN_MAX') {
      n.slice(0, 3).forEach((x, i) => {
        max[i] = x;
      });
    } else if (word === 'LUT_3D_INPUT_RANGE' || word === 'LUT_1D_INPUT_RANGE') {
      min.fill(n[0]!);
      max.fill(n[1]!);
    }
  }
  if (!size) {
    throw new EngineError('This is not a .cube file');
  }
  if (at !== data.length) {
    throw new EngineError(`This .cube file is incomplete: ${at / 4} of ${data.length / 4} entries`);
  }
  return { title, size, dimensions, min, max, data };
}

type Values = Record<string, unknown>;
const curve = (...p: [number, number][]): CurvePoint[] => p.map(([x, y]) => ({ x, y }));
/** Ready-made looks, as plain correction values. Names are ours. */
export const LOOKS: {
  id: string;
  label: string;
  values: Values;
  /** A CSS stand-in for the library card. */
  art: string;
}[] = [
  {
    id: 'teal-orange',
    label: 'Teal and orange',
    values: {
      contrast: 0.18,
      'lift/x': -0.16,
      'lift/y': -0.1,
      'gain/x': 0.13,
      'gain/y': 0.06,
      vibrance: 0.25,
    },
    art: 'contrast(1.15) saturate(1.3) hue-rotate(-8deg)',
  },
  {
    id: 'print',
    label: 'Film print',
    values: {
      'curve/master': curve([0, 0.035], [0.25, 0.21], [0.6, 0.64], [1, 0.965]),
      temperature: 0.08,
      saturation: -0.08,
      'lift/x': -0.05,
      'lift/y': -0.06,
    },
    art: 'contrast(1.05) sepia(.18)',
  },
  {
    id: 'faded-film',
    label: 'Faded film',
    values: {
      'curve/master': curve([0, 0.11], [0.3, 0.32], [0.7, 0.7], [1, 0.92]),
      saturation: -0.28,
      'lift/y': -0.08,
    },
    art: 'contrast(.8) saturate(.7) brightness(1.08)',
  },
  {
    id: 'blockbuster',
    label: 'Night blue',
    values: {
      exposure: -0.55,
      temperature: -0.32,
      contrast: 0.2,
      saturation: -0.25,
      'lift/x': -0.12,
      'lift/y': -0.14,
    },
    art: 'brightness(.65) saturate(.7) hue-rotate(18deg)',
  },
  {
    id: 'golden',
    label: 'Golden hour',
    values: {
      temperature: 0.34,
      tint: 0.04,
      exposure: 0.12,
      highlights: -0.2,
      vibrance: 0.3,
      'gain/x': 0.07,
      'gain/y': 0.06,
    },
    art: 'sepia(.35) saturate(1.5)',
  },
  {
    id: 'bleach',
    label: 'Bleach bypass',
    values: { saturation: -0.55, contrast: 0.42, highlights: -0.12 },
    art: 'contrast(1.45) saturate(.45)',
  },
  {
    id: 'noir',
    label: 'Noir',
    values: {
      saturation: -1,
      contrast: 0.45,
      blacks: -0.2,
      'curve/master': curve([0, 0], [0.28, 0.2], [0.72, 0.8], [1, 1]),
    },
    art: 'grayscale(1) contrast(1.4)',
  },
  {
    id: 'silver',
    label: 'Silver',
    values: { saturation: -1, contrast: 0.08, shadows: 0.18, 'lift/x': -0.03, 'lift/y': -0.05 },
    art: 'grayscale(1)',
  },
  {
    id: 'cross',
    label: 'Cross process',
    values: {
      'curve/red': curve([0, 0], [0.3, 0.22], [0.7, 0.8], [1, 1]),
      'curve/green': curve([0, 0], [0.3, 0.28], [0.7, 0.77], [1, 0.97]),
      'curve/blue': curve([0, 0.16], [1, 0.82]),
      saturation: 0.12,
    },
    art: 'contrast(1.2) hue-rotate(-14deg) saturate(1.4)',
  },
  {
    id: 'clean',
    label: 'Clean',
    values: { contrast: 0.1, vibrance: 0.22, highlights: -0.15, shadows: 0.14 },
    art: 'saturate(1.18) contrast(1.06)',
  },
  {
    id: 'punch',
    label: 'Punch',
    values: { contrast: 0.3, vibrance: 0.45, blacks: -0.12, whites: 0.1 },
    art: 'contrast(1.25) saturate(1.35)',
  },
  {
    id: 'pastel',
    label: 'Pastel',
    values: { contrast: -0.24, exposure: 0.3, saturation: -0.15, 'lift/x': 0.05, 'lift/y': -0.05 },
    art: 'brightness(1.15) contrast(.8) saturate(.8)',
  },
];
/** Values of a look as effect properties. */
export const lookProperties = (values: Values): [string, unknown][] =>
  Object.entries(values).map(([k, v]) => [`effect/color/${k}`, v]);
