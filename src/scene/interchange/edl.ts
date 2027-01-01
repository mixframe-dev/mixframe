/** CMX 3600 edit decision lists: one video track, four of sound, cuts, dissolves and speeds. */
import type { Cut, CutClip, CutFile, CutTrack, CutTransition, Notes } from './model';
import { endOf } from './model';
import { baseName } from './otio';
import { fromTimecode, type Rate, rateOf, toTimecode } from './time';

/** Eight letters and digits, the most the format promises to keep, and different for each file. */
function reels(): (f: CutFile) => string {
  const out = new Map<string, string>();
  const used = new Set(['BL', 'AX']);
  return (f) => {
    let r = out.get(f.id);
    if (r) {
      return r;
    }
    const clean = (f.reel ?? f.name.replace(/\.\w+$/, '')).replace(/[^a-z\d]/gi, '').toUpperCase();
    const base = clean.slice(0, 8) || 'CLIP';
    r = base;
    // Two files from one reel share its name, as they should.
    if (!f.reel) {
      for (let i = 2; used.has(r); i++) {
        r = `${base.slice(0, 8 - String(i).length)}${i}`;
      }
    }
    used.add(r);
    out.set(f.id, r);
    return r;
  };
}
export function writeEdl(
  cut: Cut,
  video: CutTrack | undefined,
  sound: CutTrack[],
  pathOf: (f: CutFile) => string,
  notes: Notes,
): string {
  const r = cut.rate;
  const start = Math.round((cut.start ?? 3600) * r.fps);
  const F = (s: number): number => Math.round(s * r.fps);
  const reel = reels();
  const tc = (frames: number): string => toTimecode(frames, r, cut.drop).replace(';', ':');
  const source = (c: CutClip): number => F((c.file?.start ?? 0) + (c.file?.kind === 'image' ? 0 : c.in));
  const run = (c: CutClip, frames: number): number =>
    c.file?.kind === 'image' ? frames : Math.round(frames * Math.abs(c.speed));
  const lines = [
    `TITLE: ${cut.name.replace(/[^\x20-\x7e]/g, '').slice(0, 70) || 'TIMELINE'}`,
    `FCM: ${cut.drop ? 'DROP FRAME' : 'NON-DROP FRAME'}`,
    '',
  ];
  let n = 0;
  const about = (c: CutClip, word: 'FROM' | 'TO', id = reel(c.file!)): string[] => [
    `* ${word} CLIP NAME: ${c.file!.name}`,
    ...(word === 'FROM' ? [`* SOURCE FILE: ${pathOf(c.file!)}`] : []),
    ...(Math.abs(c.speed - 1) > 1e-6
      ? [
          `M2   ${id.padEnd(8)}       ${(c.speed * r.fps).toFixed(1).padStart(5, '0')}                ${tc(source(c))}`,
        ]
      : []),
  ];
  const event = (
    id: string,
    channel: string,
    how: string,
    sIn: number,
    sOut: number,
    rIn: number,
    rOut: number,
  ): string =>
    `${String(n).padStart(3, '0')}  ${id.padEnd(8)} ${channel.padEnd(5)} ${how.padEnd(8)} ${tc(sIn)} ${tc(sOut)} ${tc(start + rIn)} ${tc(start + rOut)}`;
  const usable = (t: CutTrack | undefined): CutClip[] =>
    (t?.clips ?? []).filter((c) => {
      if (c.file && !c.nested && c.enabled) {
        return true;
      }
      notes.add(
        c.enabled
          ? 'An EDL only lists files: titles, colors and nested sequences are left out'
          : 'Clips that are switched off are left out',
        c.name,
        c.start,
      );
      return false;
    });
  const clips = usable(video);
  if (
    clips.some(
      (c) =>
        c.place &&
        (Math.abs(c.place.x) > 1e-4 ||
          Math.abs(c.place.y) > 1e-4 ||
          Math.abs(c.place.rotation) > 1e-3 ||
          c.placeKeys),
    )
  ) {
    notes.add('An EDL has no position, size or rotation');
  }
  if (
    [...clips, ...sound.flatMap((t) => t.clips)].some(
      (c) => c.gain !== 1 || c.gainKeys || c.opacity !== 1 || c.opacityKeys,
    )
  ) {
    notes.add('An EDL has no sound levels or opacity');
  }
  clips.forEach((c, i) => {
    const prev = clips[i - 1];
    const from = F(c.start);
    const to = F(endOf(c));
    const id = reel(c.file!);
    const joined = prev && Math.abs(endOf(prev) - c.start) < 0.5 / r.fps;
    const t = joined ? prev.out : c.from;
    n++;
    if (t) {
      // The incoming clip starts early, by as much of the transition as falls before the cut.
      const early = t === c.from ? 0 : F(t.before);
      const length = early + F(t.after);
      const left = joined ? prev : null;
      const out = left ? source(left) + run(left, F(endOf(left)) - F(left.start) - early) : 0;
      if (t.kind !== 'dissolve') {
        notes.add(`“${t.name}” becomes a dissolve in the EDL`);
      }
      lines.push(
        event(left ? reel(left.file!) : 'BL', 'V', 'C', out, out, from - early, from - early),
        event(
          id,
          'V',
          `D    ${String(length).padStart(3, '0')}`,
          source(c) - run(c, early),
          source(c) + run(c, to - from - over(c, clips[i + 1])),
          from - early,
          to - over(c, clips[i + 1]),
        ),
        ...(left ? about(left, 'FROM').slice(0, 1) : ['* FROM CLIP NAME: BLACK']),
        ...about(c, 'TO'),
        `* SOURCE FILE: ${pathOf(c.file!)}`,
      );
    } else {
      lines.push(
        event(
          id,
          'V',
          'C',
          source(c),
          source(c) + run(c, to - from - over(c, clips[i + 1])),
          from,
          to - over(c, clips[i + 1]),
        ),
        ...about(c, 'FROM'),
      );
    }
    if (c.out && !(clips[i + 1] && Math.abs(clips[i + 1]!.start - endOf(c)) < 0.5 / r.fps)) {
      notes.add('A fade to black at the end of a clip is left out', c.name, c.start);
    }
  });
  function over(c: CutClip, next: CutClip | undefined): number {
    return c.out && next && Math.abs(next.start - endOf(c)) < 0.5 / r.fps ? F(c.out.before) : 0;
  }
  sound.slice(0, 4).forEach((t, i) => {
    for (const c of usable(t)) {
      n++;
      const from = F(c.start);
      const to = F(endOf(c));
      const ch = ['A', 'A2', 'NONE', 'NONE'][i]!;
      lines.push(
        event(reel(c.file!), ch, 'C', source(c), source(c) + run(c, to - from), from, to),
        ...(i > 1 ? [`AUD  ${i === 2 ? '3' : '     4'}`] : []),
        ...about(c, 'FROM'),
      );
    }
  });
  if (sound.length > 4) {
    notes.add(
      `An EDL holds four tracks of sound: ${sound.length - 4} more ${sound.length === 5 ? 'is' : 'are'} left out`,
    );
  }
  for (const m of cut.markers) {
    lines.push(`* LOC: ${tc(start + F(m.time))} ${LOCATORS[m.color ?? 'yellow'] ?? 'YELLOW'}   ${m.name}`);
  }
  if (n > 999) {
    notes.add('Some programs stop reading an EDL after 999 events, and this one has more');
  }
  return `${lines.join('\r\n')}\r\n`;
}

const EVENT =
  /^\s*(\d+)\s+(\S+)\s+(\S+)\s+(C|D|W\d+|KB?|KO)\s+(?:(\d+)\s+)?(\d\d[:;.]\d\d[:;.]\d\d[:;.]\d\d)\s+(\d\d[:;.]\d\d[:;.]\d\d[:;.]\d\d)\s+(\d\d[:;.]\d\d[:;.]\d\d[:;.]\d\d)\s+(\d\d[:;.]\d\d[:;.]\d\d[:;.]\d\d)/;
/** The likeliest frame rate, from the highest frame number in use, and whether there are enough timecodes to trust it. */
export function guessRate(text: string, project: number): { fps: number; sure: boolean } {
  const drop = /^FCM:\s*DROP/im.test(text);
  const frames = [...text.matchAll(/\b\d\d[:;.]\d\d[:;.]\d\d[:;.](\d\d)\b/g)].map((m) => Number(m[1]));
  const top = Math.max(0, ...frames);
  const sure = frames.length >= 60;
  const base = [24, 25, 30, 50, 60].find((v) => v > top) ?? 60;
  const own = rateOf(project);
  if (drop) {
    return { fps: base > 30 ? 59.94 : 29.97, sure: true };
  }
  // The project's own rate wins while it fits and the evidence is thin, or when it is the same count.
  return own.base === base || (own.base > top && !sure)
    ? { fps: project, sure: own.base === base && sure }
    : { fps: base, sure };
}
/** Colors a locator can have. */
const LOCATORS: Record<string, string> = {
  yellow: 'YELLOW',
  green: 'GREEN',
  red: 'RED',
  purple: 'MAGENTA',
  orange: 'YELLOW',
  white: 'WHITE',
  blue: 'BLUE',
  cyan: 'CYAN',
};
/** An EDL doesn't say its frame rate, so `fps` is a suggestion that gives way when the timecodes rule it out. */
export function readEdl(text: string, fps: number, notes: Notes): Cut {
  const rows = text.split(/\r\n|\r|\n/);
  const title = /^TITLE:\s*(.*)$/im.exec(text)?.[1]?.trim() || 'EDL';
  const drop = /^FCM:\s*DROP/im.test(text);
  const top = Math.max(
    0,
    ...rows.flatMap((l) => {
      const m = EVENT.exec(l);
      return m ? m.slice(6, 10).map((t) => Number(t!.slice(-2))) : [];
    }),
  );
  let rate: Rate = rateOf(drop ? (fps > 45 ? 60000 / 1001 : 30000 / 1001) : fps);
  if (top >= rate.base) {
    rate = rateOf([24, 25, 30, 50, 60].find((v) => v > top) ?? 60);
    notes.add(
      `The timecodes don’t fit ${Math.round(fps * 100) / 100} frames a second, so ${rate.base} was used`,
    );
  }
  interface Row {
    reel: string;
    channels: string;
    how: string;
    length: number;
    sIn: number;
    sOut: number;
    rIn: number;
    rOut: number;
    id: string;
    from?: string;
    to?: string;
    file?: string;
    speed?: { reel: string; fps: number }[];
  }
  const events: Row[] = [];
  const markers: { name: string; at: number; color: string }[] = [];
  const F = (t: string): number => fromTimecode(t, rate, drop);
  for (const line of rows) {
    const m = EVENT.exec(line);
    const last = events[events.length - 1];
    if (m) {
      events.push({
        id: m[1]!,
        reel: m[2]!,
        channels: m[3]!.toUpperCase(),
        how: m[4]!.toUpperCase(),
        length: Number(m[5] ?? 0),
        sIn: F(m[6]!),
        sOut: F(m[7]!),
        rIn: F(m[8]!),
        rOut: F(m[9]!),
      });
      continue;
    }
    const c = /^\*?\s*(FROM|TO)\s+CLIP(?:\s+NAME)?(?:\s+IS)?:\s*(.*)$/i.exec(line);
    const file = /^\*\s*SOURCE FILE(?:\s+PATH)?:\s*(.*)$/i.exec(line);
    const m2 = /^M2\s+(.+?)\s+(-?\d+(?:\.\d+)?)\s+\d\d[:;.]/.exec(line);
    const aud = /^AUD\s+(.*)$/.exec(line);
    const loc = /^\*\s*LOC:\s*(\d\d[:;.]\d\d[:;.]\d\d[:;.]\d\d)\s+(\S+)\s*(.*)$/i.exec(line);
    if (loc) {
      markers.push({
        name: loc[3]!.trim() || 'Marker',
        at: F(loc[1]!),
        color: Object.keys(LOCATORS).find((k) => LOCATORS[k] === loc[2]!.toUpperCase()) ?? 'yellow',
      });
    }
    if (!last) {
      continue;
    }
    if (c) {
      last[c[1]!.toLowerCase() as 'from' | 'to'] = c[2]!.trim();
    } else if (file) {
      last.file = file[1]!.trim();
    } else if (m2) {
      (last.speed ??= []).push({ reel: m2[1]!, fps: Number(m2[2]) });
    } else if (aud) {
      last.channels += aud[1]!
        .replace(/\s+/g, '')
        .split('')
        .map((x) => `A${x}`)
        .join('');
    }
  }
  if (!events.length) {
    throw new Error('This file has no edits in it');
  }
  const files = new Map<string, CutFile>();
  const start = Math.min(...events.map((e) => e.rIn));
  const hour = drop ? fromTimecode('01:00:00;00', rate, true) : 3600 * rate.base;
  const into = start % hour;
  /* The timeline starts on the hour, unless the first edit is more than ten seconds past it. */ const zero =
    into > 10 * rate.base ? start : start - into;
  const sec = (f: number): number => f / rate.fps;
  const lanes = new Map<string, CutTrack>();
  const lane = (key: string, kind: 'video' | 'audio'): CutTrack => {
    let t = lanes.get(key);
    if (!t) {
      lanes.set(key, (t = { kind, name: '', enabled: true, locked: false, clips: [] }));
    }
    return t;
  };
  events.forEach((e, i) => {
    const pair = events[i - 1]?.id === e.id ? events[i - 1]! : null;
    const moving = e.how !== 'C';
    if (/^(BL|BLACK)$/i.test(e.reel) || e.rOut <= e.rIn) {
      return;
    }
    // Both halves of a transition can carry the comments.
    const named = moving ? (e.to ?? pair?.to ?? e.from) : (e.from ?? e.to);
    const path = e.file ?? undefined;
    const name = named || (path ? baseName(path) : e.reel);
    const id = `${e.reel}|${named ?? path ?? ''}`;
    const sound = !/V/.test(e.channels) && e.channels !== 'B' && e.channels !== 'NONE';
    let f = files.get(id);
    if (!f) {
      files.set(
        id,
        (f = {
          id,
          name: path && /\.\w{2,5}$/.test(path) ? baseName(path) : name,
          kind:
            sound && !/\.(mov|mp4|mxf)$/i.test(name)
              ? 'audio'
              : /\.(png|jpe?g|tiff?|bmp|gif)$/i.test(name)
                ? 'image'
                : 'video',
          ...(path ? { path } : {}),
          ...(/^AX$/i.test(e.reel) ? {} : { reel: e.reel }),
        }),
      );
    }
    const m2 = e.speed?.find((s) => s.reel === e.reel) ?? e.speed?.[0];
    const speed = m2
      ? Math.round((m2.fps / rate.fps) * 1e4) / 1e4
      : e.sOut - e.sIn > 0 && Math.abs(e.sOut - e.sIn - (e.rOut - e.rIn)) > 1
        ? (e.sOut - e.sIn) / (e.rOut - e.rIn)
        : 1;
    const link = `edit-${e.id}-${e.rIn}`;
    const base: CutClip = {
      name,
      file: f,
      start: sec(e.rIn - zero),
      duration: sec(e.rOut - e.rIn),
      in: sec(e.sIn),
      absolute: f.kind !== 'image',
      speed: Math.abs(speed - 1) < 0.002 ? 1 : speed,
      enabled: true,
      opacity: 1,
      gain: 1,
    };
    const spots: [string, 'video' | 'audio'][] = [
      ...(/V|^B$/.test(e.channels) ? [['V', 'video'] as [string, 'video']] : []),
      ...(e.channels === 'B' || /^A(\/?V)?$|^AA/.test(e.channels) || /^A($|A\d|\/)/.test(e.channels)
        ? [['A1', 'audio'] as [string, 'audio']]
        : []),
      ...['2', '3', '4']
        .filter((x) => new RegExp(`A${x}`).test(e.channels) || (x === '2' && /^AA/.test(e.channels)))
        .map((x) => [`A${x}`, 'audio'] as [string, 'audio']),
    ];
    for (const [key, kind] of spots) {
      const t = lane(key, kind);
      const c: CutClip = { ...base, ...(spots.length > 1 ? { link } : {}) };
      const prev = t.clips[t.clips.length - 1];
      if (moving && kind === 'video') {
        const length = sec(e.length || 0);
        const black = !!pair && /^(BL|BLACK)$/i.test(pair.reel);
        const x: CutTransition = {
          kind: e.how === 'D' ? 'dissolve' : 'wipe',
          name: e.how === 'D' ? 'Dissolve' : 'Wipe',
          before: 0,
          after: length,
        };
        if (black || !prev || Math.abs(endOf(prev) - c.start) > 0.5 / rate.fps) {
          c.from = x;
        } else {
          prev.out = x;
        }
      }
      t.clips.push(c);
    }
  });
  if (!lanes.size) {
    throw new Error('This file has no edits in it');
  }
  const order = [...lanes.keys()].sort((a, b) => (a === 'V' ? -1 : b === 'V' ? 1 : a.localeCompare(b)));
  return {
    name: title,
    rate,
    drop: drop && rate.ntsc,
    width: 0,
    height: 0,
    start: sec(zero),
    tracks: order.map((k) => ({
      ...lanes.get(k)!,
      clips: lanes.get(k)!.clips.sort((a, b) => a.start - b.start),
    })),
    markers: markers.map((m) => ({
      name: m.name,
      time: Math.max(0, sec(m.at - zero)),
      duration: 0,
      color: m.color,
    })),
  };
}
