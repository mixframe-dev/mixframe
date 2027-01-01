/** Templates that come with the editor: small films built from text and shapes, so no files are fetched. */
import { svgAddress } from '../../editor/components/svg';
import { CreativeEngine } from '../../engine/creative-engine';
import type { AssetDefinition } from '../../scene/api/asset';
import type { Color } from '../../scene/document/types';

type Make = (k: Kit) => void;
/** A film leader, with one frame of tone and one frame of a number, has to know how long a frame is. */
export const LEADER = 'countdown';
export const leaderLength = (rate: number): number => (8 * Math.round(rate)) / rate;
interface TextSpec {
  x?: number;
  y: number;
  size: number;
  weight?: string;
  color?: string;
  font?: string;
  align?: 'Left' | 'Center' | 'Right';
  from: number;
  for: number;
  open?: string;
  enter?: string;
  width?: number;
  caps?: boolean;
  /** Lines there is room for. */
  rows?: number;
  spacing?: number;
  follow?: string;
}
interface Kit {
  e: CreativeEngine;
  w: number;
  h: number;
  rate: number;
  box(
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    from: number,
    last: number,
    o?: { follow?: string; radius?: number; enter?: string; edge?: string; name?: string },
  ): number;
  text(t: string, o: TextSpec): number;
  slot(name: string, x: number, y: number, w: number, h: number, from: number, last: number): number;
  color(name: string, v: string): void;
  length(s: number): void;
}
const rgb = (h: string): Color => ({
  r: parseInt(h.slice(1, 3), 16) / 255,
  g: parseInt(h.slice(3, 5), 16) / 255,
  b: parseInt(h.slice(5, 7), 16) / 255,
  a: 1,
});
const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = 'Inter, "Helvetica Neue", Arial, sans-serif';
const NARROW = '"Arial Narrow", "Helvetica Neue Condensed", Impact, sans-serif';

async function build(make: Make, w: number, h: number, rate: number): Promise<string> {
  const e = await CreativeEngine.init();
  e.scene.create('Free', { styled: true, page: { size: { width: w, height: h } } });
  const { block: B, variable: V, edits: E } = e;
  const page = e.scene.getCurrentPage()!;
  B.setFloat(e.scene.get()!, 'scene/frameRate', rate);
  const put = (id: number, from: number, last: number, enter?: string, edge?: string): number => {
    B.appendChild(E.newTrack(), id);
    B.setTimeOffset(id, from);
    B.setDuration(id, last);
    if (enter) {
      const a = B.createAnimation(enter, true);
      B.setDuration(a, Math.min(0.7, last / 3));
      if (edge) {
        B.setEnum(a, 'animation/wipe/direction', edge);
      }
      B.setInAnimation(id, a);
      const o = B.createAnimation('fade', true);
      B.setDuration(o, Math.min(0.35, last / 4));
      B.setOutAnimation(id, o);
    }
    return id;
  };
  make({
    e,
    w,
    h,
    rate,
    color: (n, v) => V.setColor(n, rgb(v)),
    length: (s) => B.setDuration(page, s),
    box: (x, y, bw, bh, color, from, last, o = {}) => {
      const id = B.create('graphic', true);
      const s = B.createShape('rect', true);
      B.setShape(id, s);
      B.setFill(id, B.createFill('color', true));
      B.setSize(id, bw, bh);
      B.setPosition(id, x, y);
      if (o.radius) {
        for (const c of ['TL', 'TR', 'BL', 'BR']) {
          B.setFloat(s, `shape/rect/cornerRadius${c}`, o.radius);
        }
      }
      const c = rgb(color);
      B.setFillSolidColor(id, c.r, c.g, c.b, 1);
      if (o.follow) {
        B.setVariableBinding(id, 'fill/solid/color', o.follow);
      }
      if (o.name) {
        B.setName(id, o.name);
      }
      return put(id, from, last, o.enter, o.edge);
    },
    text: (t, o) => {
      const id = B.create('text', true);
      B.setFill(id, B.createFill('color', true));
      B.replaceText(id, t);
      B.setTypeface(id, { name: o.font ?? SANS, fonts: [] });
      B.setTextFontWeight(id, o.weight ?? 'bold');
      B.setTextFontSize(id, o.size);
      B.setFloat(id, 'text/letterSpacing', o.spacing ?? 0);
      B.setFloat(id, 'text/lineHeight', 1.1);
      if (o.caps) {
        B.setTextCase(id, 'Uppercase');
      }
      const c = rgb(o.color ?? '#ffffff');
      B.setTextColor(id, c);
      if (o.follow) {
        B.setVariableBinding(id, 'fill/solid/color', o.follow);
      }
      const width = o.width ?? w * 0.86;
      const align = o.align ?? 'Center';
      B.setWidthMode(id, 'Absolute');
      B.setWidth(id, width);
      B.setEnum(id, 'text/horizontalAlignment', align);
      B.setPosition(id, o.x ?? (w - width) / 2, o.y);
      B.setHeightMode(id, 'Absolute');
      B.setHeight(id, o.size * 1.1 * (o.rows ?? 1) + 2);
      B.setBool(id, 'text/automaticFontSizeEnabled', true);
      put(id, o.from, o.for, o.enter ?? 'fade');
      if (o.open) {
        B.setName(id, o.open);
        E.templates.open(id);
      }
      return id;
    },
    slot: (name, x, y, sw, sh, from, last) => {
      const id = B.create('graphic', true);
      B.setShape(id, B.createShape('rect', true));
      const f = B.createFill('image', true);
      B.setString(f, 'fill/image/imageFileURI', PICTURE);
      B.setFill(id, f);
      B.setSize(id, sw, sh);
      B.setPosition(id, x, y);
      B.setKind(id, 'image');
      B.setName(id, name);
      B.setContentFillMode(id, 'Cover');
      put(id, from, last, 'fade');
      E.templates.open(id);
      return id;
    },
  });
  const out = await e.scene.saveToString();
  e.dispose();
  return out;
}
/** Stands where a picture goes until there is one. */
const PICTURE = svgAddress(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#5a6b85"/><stop offset="1" stop-color="#2b3444"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#g)"/><g fill="none" stroke="#ffffff66" stroke-width="16" stroke-linejoin="round"><rect x="650" y="390" width="300" height="220" rx="24"/><path d="M660 580l90-90 70 60 60-50 70 70"/><circle cx="870" cy="450" r="20"/></g></svg>',
);

/** One tenth of a second of a 1 kHz sine at -20 dBFS, as a WAV address. The clip shows a frame of it. */
function pop(): string {
  const rate = 48000;
  const n = rate / 10;
  const b = new Uint8Array(44 + n * 2);
  const v = new DataView(b.buffer);
  const word = (at: number, s: string): void => {
    for (let i = 0; i < 4; i++) {
      b[at + i] = s.charCodeAt(i);
    }
  };
  word(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  word(8, 'WAVE');
  word(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  word(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 1000 * i) / rate) * 3277), true);
  }
  let s = '';
  for (const x of b) {
    s += String.fromCharCode(x);
  }
  return `data:audio/wav;base64,${btoa(s)}`;
}
/** The countdown before a film, in the manner of the SMPTE Universal Leader: "Picture start" for one frame, 8 to 3 a second each with the hand going round, 2 for one frame over color bars with the pop, and black until the picture two seconds later. */
const leader: Make = ({ e, w, h, rate, color, length }) => {
  const { block: B, edits: E } = e;
  const page = e.scene.getCurrentPage()!;
  const n = Math.round(rate);
  const frame = 1 / rate;
  const second = n / rate;
  const counted = 6 * second;
  const all = leaderLength(rate);
  const s = Math.min(w, h);
  const reach = Math.hypot(w, h) / 2;
  const INK = '#141414';
  const LIGHT = '#aaa8a3';
  const SHADE = '#807e7a';
  const LINE = '#f6f5f0';
  length(all);
  color('background', LIGHT);
  color('sweep', SHADE);
  color('ink', INK);
  color('circles', LINE);
  const track = (name: string): number => {
    const t = E.newTrack();
    B.setBool(t, 'track/automaticallyManageBlockOffsets', false);
    B.setName(t, name);
    return t;
  };
  const put = (t: number, id: number, name: string, from: number, last: number): number => {
    B.setName(id, name);
    B.appendChild(t, id);
    B.setTimeOffset(id, from);
    B.setDuration(id, last);
    return id;
  };
  const draw = (
    shape: string,
    x: number,
    y: number,
    bw: number,
    bh: number,
    fill: string | null,
    follow?: string,
  ): number => {
    const id = B.create('graphic', true);
    B.setShape(id, B.createShape(shape, true));
    B.setFill(id, B.createFill('color', true));
    B.setSize(id, bw, bh);
    B.setPosition(id, x, y);
    if (fill) {
      const c = rgb(fill);
      B.setFillSolidColor(id, c.r, c.g, c.b, 1);
      if (follow) {
        B.setVariableBinding(id, 'fill/solid/color', follow);
      }
    } else {
      B.setFillEnabled(id, false);
    }
    return id;
  };
  const outline = (id: number, width: number, c: string, follow: string): number => {
    B.setStrokeEnabled(id, true);
    B.setStrokeWidth(id, width);
    B.setStrokeColor(id, rgb(c));
    B.setVariableBinding(id, 'stroke/color', follow);
    return id;
  };
  const line = (values: [number, number][]): Parameters<typeof B.setTimedKeyframes>[2] =>
    values.map(([time, value]) => ({
      time,
      value: { type: 'Float' as const, value },
      easing: { type: 'Preset' as const, preset: 'Linear' as const },
    }));
  const ground = track('Background');
  put(ground, draw('rect', 0, 0, w, h, LIGHT, 'background'), 'Background', 0, counted);
  put(ground, draw('rect', 0, 0, w, h, '#000000'), 'Black', counted, all - counted);
  // The clock wipe is a circle whose line is so wide that it reaches from the middle to the corners, drawn all the way round once a second.
  const wipes = track('Clock wipe');
  for (let i = 0; i < 6; i++) {
    const id = outline(
      draw('ellipse', w / 2 - reach * 0.52, h / 2 - reach * 0.52, reach * 1.04, reach * 1.04, null),
      reach * 1.04,
      SHADE,
      'sweep',
    );
    const t = B.createModifier('trim', true);
    B.appendModifier(id, t);
    B.setTimedKeyframes(
      t,
      'modifier/trim/end',
      line([
        [0, 0],
        [second, 1],
      ]),
    );
    put(wipes, id, `Wipe ${8 - i}`, i * second, second);
  }
  const thin = Math.max(1, s * 0.0028);
  const cross = track('Crosshair');
  const a = draw('vector_path', 0, 0, w, h, null);
  B.setString(B.getShape(a)!, 'shape/vector_path/path', `M0 ${h / 2}L${w} ${h / 2}M${w / 2} 0L${w / 2} ${h}`);
  B.setFloat(B.getShape(a)!, 'shape/vector_path/width', w);
  B.setFloat(B.getShape(a)!, 'shape/vector_path/height', h);
  put(cross, outline(a, thin, INK, 'ink'), 'Crosshair', 0, counted);
  const hand = draw('rect', w / 2 - thin, h / 2 - reach * 1.05, thin * 2, reach * 1.05, INK, 'ink');
  B.setFloat(hand, 'transform/anchor/x', 0.5);
  B.setFloat(hand, 'transform/anchor/y', 1);
  B.setTimedKeyframes(
    hand,
    'rotation',
    line([
      [0, 0],
      [6 * second, 12 * Math.PI],
    ]),
  );
  put(track('Clock hand'), hand, 'Clock hand', 0, counted);
  for (const [name, d] of [
    ['Inner circle', 0.72],
    ['Outer circle', 0.84],
  ] as const) {
    put(
      track(name),
      outline(
        draw('ellipse', (w - s * d) / 2, (h - s * d) / 2, s * d, s * d, null),
        s * 0.011,
        LINE,
        'circles',
      ),
      name,
      0,
      counted,
    );
  }
  // The flash: SMPTE bars at 75% for one frame, drawn as plain shapes so that they are there the instant they are due.
  const bars: number[] = [];
  const bar = (x: number, y: number, bw: number, bh: number, c: string): void => {
    const l = Math.round(x * w);
    const t = Math.round(y * h);
    bars.push(draw('rect', l, t, Math.round((x + bw) * w) - l, Math.round((y + bh) * h) - t, c));
  };
  ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'].forEach((c, i) =>
    bar(i / 7, 0, 1 / 7, 2 / 3, c),
  );
  ['#0000c0', '#131313', '#c000c0', '#131313', '#00c0c0', '#131313', '#c0c0c0'].forEach((c, i) =>
    bar(i / 7, 2 / 3, 1 / 7, 1 / 12, c),
  );
  ['#00214c', '#ffffff', '#32006a', '#131313'].forEach((c, i) => bar((i * 5) / 28, 0.75, 5 / 28, 0.25, c));
  ['#090909', '#131313', '#1d1d1d'].forEach((c, i) => bar(5 / 7 + i / 21, 0.75, 1 / 21, 0.25, c));
  bar(6 / 7, 0.75, 1 / 7, 0.25, '#131313');
  const flash = track('Color bars');
  for (const id of bars) {
    B.appendChild(page, id);
    B.setTimeOffset(id, counted);
    B.setDuration(id, frame);
  }
  const chart = B.group(bars);
  put(flash, chart, 'Color bars', counted, frame);
  const words = (t: string, size: number): number => {
    const id = B.create('text', true);
    B.setFill(id, B.createFill('color', true));
    B.replaceText(id, t);
    B.setTypeface(id, { name: '"Helvetica Neue", Helvetica, Arial, sans-serif', fonts: [] });
    B.setTextFontWeight(id, 'bold');
    B.setTextFontSize(id, size);
    B.setFloat(id, 'text/lineHeight', 1.3);
    B.setTextColor(id, rgb(INK));
    B.setVariableBinding(id, 'fill/solid/color', 'ink');
    B.setWidthMode(id, 'Absolute');
    B.setWidth(id, w);
    B.setHeightMode(id, 'Absolute');
    B.setHeight(id, h);
    B.setEnum(id, 'text/horizontalAlignment', 'Center');
    B.setEnum(id, 'text/verticalAlignment', 'Center');
    return id;
  };
  const numbers = track('Numbers');
  const card = track('Picture start');
  put(numbers, words('8', s * 0.5), '8', frame, second - frame);
  for (let i = 1; i < 6; i++) {
    put(numbers, words(String(8 - i), s * 0.5), String(8 - i), i * second, second);
  }
  // White, so that it reads on every bar.
  const two = words('2', s * 0.5);
  B.removeVariableBinding(two, 'fill/solid/color');
  B.setTextColor(two, rgb('#ffffff'));
  put(numbers, two, '2', 6 * second, frame);
  const plate = draw('rect', 0, 0, w, h, LIGHT, 'background');
  const title = words('PICTURE\nSTART', Math.min(h * 0.24, w * 0.17));
  const start = track('Words');
  put(card, plate, 'Picture start', 0, frame);
  put(start, title, 'Picture start', 0, frame);
  const beep = B.create('audio', true);
  const sound = track('2-pop');
  B.setEnum(sound, 'track/kind', 'Audio');
  B.setString(beep, 'audio/fileURI', pop());
  B.setDouble(beep, 'audio/totalDuration', 0.1);
  B.setTrimLength(beep, frame);
  B.setEnum(beep, 'duck/mode', 'Off');
  put(sound, beep, '2-pop', 6 * second, frame);
};
const LIST: { id: string; label: string; group: string; seconds: number; art: string; make: Make }[] = [
  {
    id: 'opener',
    label: 'Opener',
    group: 'Titles',
    seconds: 4,
    art: '<rect width="96" height="54" fill="#16181d"/><rect x="0" y="24" width="96" height="6" fill="#ff8562"/><text x="48" y="21" font-size="12" font-weight="800">OPENER</text><text x="48" y="41" font-size="6">A SHORT LINE</text>',
    make: (k) => {
      k.length(4);
      k.color('accent', '#ff8562');
      k.box(0, 0, k.w, k.h, '#121317', 0, 4, { name: 'Background' });
      k.box(k.w * 0.3, k.h * 0.545, k.w * 0.4, k.h * 0.008, '#ff8562', 0.3, 3.7, {
        follow: 'accent',
        enter: 'wipe',
        name: 'Line',
      });
      k.text('Your title', {
        y: k.h * 0.53 - Math.min(k.h * 0.15, k.w * 0.14) * 1.1,
        size: Math.min(k.h * 0.15, k.w * 0.14),
        weight: 'extraBold',
        spacing: -0.02,
        from: 0.2,
        for: 3.8,
        open: 'Title',
        enter: 'letters_text',
      });
      k.text('A short line about it', {
        y: k.h * 0.575,
        size: Math.min(k.h * 0.042, k.w * 0.05),
        weight: 'medium',
        color: '#c9ced8',
        from: 0.7,
        for: 3.3,
        open: 'Subtitle',
      });
    },
  },
  {
    id: 'lower-third',
    label: 'Name and role',
    group: 'Titles',
    seconds: 5,
    art: '<rect width="96" height="54" fill="#39465a"/><rect x="8" y="33" width="46" height="9" fill="#fff"/><rect x="8" y="42" width="32" height="6" fill="#4b7bff"/><text x="11" y="40" font-size="6.500" font-weight="700" text-anchor="start" style="fill:#111">Ada Moreno</text>',
    make: (k) => {
      k.length(5);
      k.color('accent', '#4b7bff');
      const x = k.w * 0.06;
      const y = k.h * 0.74;
      const w = Math.min(k.w * 0.8, k.h * 0.75);
      k.box(x, y, w, k.h * 0.09, '#ffffff', 0, 5, { enter: 'wipe', name: 'Plate' });
      k.box(x, y + k.h * 0.09, w * 0.72, k.h * 0.055, '#4b7bff', 0.2, 4.8, {
        follow: 'accent',
        enter: 'wipe',
        name: 'Bar',
      });
      k.text('Ada Moreno', {
        x: x + k.h * 0.025,
        y: y + k.h * 0.014,
        width: w - k.h * 0.05,
        size: k.h * 0.055,
        color: '#14161b',
        align: 'Left',
        from: 0.25,
        for: 4.7,
        open: 'Name',
      });
      k.text('Director', {
        x: x + k.h * 0.025,
        y: y + k.h * 0.099,
        width: w * 0.7,
        size: k.h * 0.032,
        weight: 'semiBold',
        align: 'Left',
        from: 0.45,
        for: 4.5,
        open: 'Role',
      });
    },
  },
  {
    id: 'quote',
    label: 'Quote',
    group: 'Titles',
    seconds: 6,
    art: '<rect width="96" height="54" fill="#f1ece3"/><text x="48" y="30" font-size="10" font-style="italic" font-family="Georgia" style="fill:#25211b">“Well said.”</text><text x="48" y="43" font-size="5" style="fill:#7a6f5f">SOMEONE</text>',
    make: (k) => {
      k.length(6);
      k.color('paper', '#f1ece3');
      k.color('ink', '#25211b');
      k.box(0, 0, k.w, k.h, '#f1ece3', 0, 6, { follow: 'paper', name: 'Background' });
      k.text('“Say something worth repeating, and say it once.”', {
        y: k.h * 0.3,
        width: k.w * 0.76,
        rows: 4,
        size: Math.min(k.w, k.h) * 0.085,
        weight: 'normal',
        font: SERIF,
        follow: 'ink',
        from: 0.2,
        for: 5.8,
        open: 'Quote',
        enter: 'blur',
      });
      k.text('Name of the person', {
        y: k.h * 0.74,
        size: Math.min(k.w, k.h) * 0.034,
        weight: 'semiBold',
        follow: 'ink',
        caps: true,
        spacing: 0.14,
        from: 1,
        for: 5,
        open: 'Who said it',
      });
    },
  },
  {
    id: 'product',
    label: 'Product',
    group: 'Promos',
    seconds: 8,
    art: '<rect width="96" height="54" fill="#14161b"/><rect x="50" width="46" height="54" fill="#5a6b85"/><text x="8" y="22" font-size="9" font-weight="800" text-anchor="start">New in</text><rect x="8" y="34" width="26" height="9" rx="4.500" fill="#7dff9b"/><text x="21" y="40.500" font-size="5.500" font-weight="700" style="fill:#0d1a10">$49</text>',
    make: (k) => {
      const wide = k.w > k.h;
      const s = Math.min(k.w, k.h);
      k.length(8);
      k.color('accent', '#7dff9b');
      k.color('background', '#14161b');
      k.box(0, 0, k.w, k.h, '#14161b', 0, 8, { follow: 'background', name: 'Background' });
      if (wide) {
        k.slot('Photo', k.w * 0.48, 0, k.w * 0.52, k.h, 0, 8);
      } else {
        k.slot('Photo', 0, 0, k.w, k.h * 0.55, 0, 8);
      }
      const x = k.w * 0.06;
      const y = wide ? k.h * 0.26 : k.h * 0.6;
      const w = wide ? k.w * 0.39 : k.w * 0.88;
      k.text('Name of the product', {
        x,
        y,
        width: w,
        rows: 2,
        size: s * 0.1,
        weight: 'extraBold',
        spacing: -0.02,
        align: 'Left',
        from: 0.3,
        for: 7.7,
        open: 'Product',
        enter: 'pan',
      });
      k.text('One reason to want it.', {
        x,
        y: y + s * 0.26,
        width: w,
        rows: 2,
        size: s * 0.04,
        weight: 'normal',
        color: '#c3c9d4',
        align: 'Left',
        from: 0.8,
        for: 7.2,
        open: 'Reason',
      });
      k.box(x, y + s * 0.4, s * 0.3, s * 0.105, '#7dff9b', 1.4, 6.6, {
        follow: 'accent',
        radius: s * 0.05,
        enter: 'pop',
        name: 'Button',
      });
      k.text('$49', {
        x,
        y: y + s * 0.421,
        width: s * 0.3,
        size: s * 0.055,
        weight: 'extraBold',
        color: '#0d1a10',
        from: 1.5,
        for: 6.5,
        open: 'Price',
      });
    },
  },
  {
    id: 'offer',
    label: 'Big offer',
    group: 'Promos',
    seconds: 5,
    art: '<rect width="96" height="54" fill="#ffe14d"/><text x="48" y="32" font-size="20" font-weight="900" style="fill:#16140a">50% OFF</text><text x="48" y="43" font-size="6" font-weight="700" style="fill:#16140a">THIS WEEK ONLY</text>',
    make: (k) => {
      const s = Math.min(k.w, k.h);
      k.length(5);
      k.color('background', '#ffe14d');
      k.color('ink', '#16140a');
      k.box(0, 0, k.w, k.h, '#ffe14d', 0, 5, { follow: 'background', name: 'Background' });
      k.text('50% off', {
        y: k.h * 0.5 - s * 0.2,
        size: s * 0.27,
        weight: 'heavy',
        font: NARROW,
        caps: true,
        follow: 'ink',
        from: 0,
        for: 5,
        open: 'Offer',
        enter: 'pop',
      });
      k.text('This week only', {
        y: k.h * 0.5 + s * 0.12,
        size: s * 0.06,
        weight: 'bold',
        caps: true,
        spacing: 0.08,
        follow: 'ink',
        from: 0.5,
        for: 4.5,
        open: 'Small print',
      });
    },
  },
  {
    id: 'end-card',
    label: 'End card',
    group: 'Promos',
    seconds: 6,
    art: '<rect width="96" height="54" fill="#1b1330"/><rect x="33" y="8" width="30" height="19" fill="#5a6b85"/><text x="48" y="38" font-size="8" font-weight="800">Thanks</text><text x="48" y="47" font-size="5.500" style="fill:#b79bff">example.com</text>',
    make: (k) => {
      const s = Math.min(k.w, k.h);
      k.length(6);
      k.color('accent', '#b79bff');
      k.color('background', '#1b1330');
      k.box(0, 0, k.w, k.h, '#1b1330', 0, 6, { follow: 'background', name: 'Background' });
      k.slot('Logo or picture', (k.w - s * 0.56) / 2, k.h * 0.5 - s * 0.36, s * 0.56, s * 0.35, 0.2, 5.8);
      k.text('Thanks for watching', {
        y: k.h * 0.5 + s * 0.06,
        size: s * 0.085,
        weight: 'extraBold',
        from: 0.4,
        for: 5.6,
        open: 'Message',
      });
      k.text('example.com', {
        y: k.h * 0.5 + s * 0.2,
        size: s * 0.045,
        weight: 'semiBold',
        follow: 'accent',
        from: 0.8,
        for: 5.2,
        open: 'Address',
      });
    },
  },
  {
    id: LEADER,
    label: 'Academy leader',
    group: 'Leaders',
    seconds: 8,
    art: '<rect width="96" height="54" fill="#aaa8a3"/><path d="M48 27V-28H103V60Z" fill="#807e7a"/><path d="M0 27H96M48 0V54M48 27L82 61" stroke="#141414" stroke-width=".6"/><g fill="none" stroke="#f6f5f0" stroke-width="1.200"><circle cx="48" cy="27" r="19"/><circle cx="48" cy="27" r="22.500"/></g><text x="48" y="36.500" font-size="27" font-weight="700" style="fill:#141414">3</text>',
    make: leader,
  },
];
/** The ready-made templates, made to fit a frame and its rate. */
export const starter = (id: string, w: number, h: number, rate = 30): Promise<string> => {
  const s = LIST.find((x) => x.id === id);
  if (!s) {
    throw new Error(`There is no template "${id}"`);
  }
  return build(s.make, w, h, rate);
};
export const STARTERS: AssetDefinition[] = LIST.map(
  (s) =>
    ({
      id: s.id,
      label: { en: s.label },
      groups: [s.group],
      meta: {
        kind: 'template',
        duration: s.seconds,
        thumbUri: svgAddress(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 54" fill="#fff" font-family="Inter, Arial, sans-serif" text-anchor="middle">${s.art}</svg>`,
        ),
      },
      payload: { starter: s.id },
    }) as unknown as AssetDefinition,
);
