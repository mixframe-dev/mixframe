/** A cut, free of any editor or file format: what every format is written from and read into. Times are in seconds. */
import type { Rate } from './time';

export interface CutKey {
  time: number;
  value: number;
}
/** A place in the frame. `scale` is against the file's own pixels, `x` and `y` go from the middle of the frame in fractions of it, `rotation` is clockwise degrees. */
export interface CutPlace {
  scale: number;
  x: number;
  y: number;
  rotation: number;
}
export interface CutFile {
  /** One per file, whatever it is called. */
  id: string;
  name: string;
  /** Where the file is, as far as this cut knows. */
  path?: string;
  kind: 'video' | 'image' | 'audio';
  duration?: number;
  rate?: Rate;
  width?: number;
  height?: number;
  channels?: number;
  sampleRate?: number;
  /** Timecode of its first frame, in seconds. Missing when nobody has said. */
  start?: number;
  reel?: string;
  /** On the footage itself, from its first frame. */
  markers?: CutMarker[];
  /** The address it had in the editor that wrote this. */
  uri?: string;
}
export interface CutText {
  text: string;
  font?: string;
  size?: number;
  color?: [number, number, number, number];
  align?: 'left' | 'center' | 'right';
}
export interface CutClip {
  name: string;
  start: number;
  duration: number;
  file?: CutFile;
  /** Source time of the first frame, from the start of the file. */
  in: number;
  /** Set instead when the file's own start is unknown: `in` is then a timecode. */
  absolute?: boolean;
  /** 1 is normal, 0 holds one frame, negative plays backwards from `in`. */
  speed: number;
  enabled: boolean;
  /** Clips that belong together, such as a picture and its sound. */
  link?: string;
  place?: CutPlace;
  placeKeys?: (CutPlace & { time: number })[];
  opacity: number;
  opacityKeys?: CutKey[];
  blend?: string;
  /** 1 is unchanged. */
  gain: number;
  gainKeys?: CutKey[];
  text?: CutText;
  color?: [number, number, number, number];
  /** A sequence inside this clip; `in` is where it starts. */
  nested?: Cut;
  /** A transition into the next clip, or out to black. `before` and `after` are its reach either side of the cut. */
  out?: CutTransition;
  /** A transition from black. */
  from?: CutTransition;
}
export interface CutTransition {
  kind: 'dissolve' | 'black' | 'white' | 'wipe' | 'other';
  name: string;
  before: number;
  after: number;
}
export interface CutTrack {
  kind: 'video' | 'audio';
  name: string;
  enabled: boolean;
  locked: boolean;
  clips: CutClip[];
}
export interface CutMarker {
  name: string;
  time: number;
  duration: number;
  color?: string;
  note?: string;
}
export interface Cut {
  name: string;
  rate: Rate;
  drop: boolean;
  width: number;
  height: number;
  /** Timecode where the timeline starts, in seconds. */
  start?: number;
  /** Bottom to top, sound after picture. */
  tracks: CutTrack[];
  markers: CutMarker[];
}

/** Those of a clip's file that fall inside what it plays. */
export const markersOn = (c: CutClip): CutMarker[] => {
  const a = c.speed < 0 ? c.in + c.duration * c.speed : c.in;
  const b = c.in + c.duration * Math.max(0, c.speed);
  return (c.absolute ? [] : (c.file?.markers ?? [])).filter((m) => m.time >= a - 1e-6 && m.time < b);
};
/** Several clips can show the same one. */
export function noteMarker(f: CutFile, m: CutMarker): void {
  if (!f.markers?.some((x) => x.name === m.name && Math.abs(x.time - m.time) < 0.03)) {
    (f.markers ??= []).push(m);
  }
}

/** Something that didn't fit. */
export interface CutNote {
  what: string;
  clip?: string;
  time?: number;
}
export class Notes {
  readonly list: CutNote[] = [];
  add(what: string, clip?: string, time?: number): void {
    if (!this.list.some((n) => n.what === what && n.clip === clip && n.time === time)) {
      this.list.push({
        what,
        ...(clip !== undefined ? { clip } : {}),
        ...(time !== undefined ? { time } : {}),
      });
    }
  }
}
export const endOf = (c: CutClip): number => c.start + c.duration;
/** Every file, once. */
export function filesOf(cut: Cut, out = new Map<string, CutFile>()): Map<string, CutFile> {
  for (const t of cut.tracks) {
    for (const c of t.clips) {
      if (c.file && !out.has(c.file.id)) {
        out.set(c.file.id, c.file);
      }
      if (c.nested) {
        filesOf(c.nested, out);
      }
    }
  }
  return out;
}
/** A name any system can store. */
export const cleanName = (n: string): string =>
  n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '') || 'clip';
/** File names that stay apart in one folder and are legal on every system. */
export function safeNames(files: Iterable<CutFile>): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const f of files) {
    const clean = cleanName(f.name);
    const dot = clean.lastIndexOf('.');
    const stem = dot > 0 ? clean.slice(0, dot) : clean;
    const ext = dot > 0 ? clean.slice(dot) : '';
    let name = clean;
    for (let i = 2; used.has(name.toLowerCase()); i++) {
      name = `${stem}_${i}${ext}`;
    }
    used.add(name.toLowerCase());
    out.set(f.id, name);
  }
  return out;
}
