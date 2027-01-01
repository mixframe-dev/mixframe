/** The same calls in both engines. Edits are compared by their numbers, looks by their pixels. */
export interface Tools {
  e: any;
  B: any;
  page: number;
  which: 'own' | 'reference';
  /** Waits until both have worked out their layout. */
  settle(): Promise<void>;
  picture(label: string, at?: number): Promise<void>;
  graphic(shape?: string, x?: number, y?: number, w?: number, h?: number, color?: number[]): number;
}
export interface Case {
  name: string;
  /** Why it is different on purpose. */
  differs?: string;
  /** The largest difference between two numbers that still counts as the same. */
  within?: number;
  /** The largest share of pixels, in percent, that may look different. */
  alike?: number;
  run(t: Tools): Promise<unknown> | unknown;
}
type Id = number;
const r = (v: number): number => Math.round(v * 1e4) / 1e4;
const track = ({ B, page }: Tools, managed = true): Id => {
  const t = B.create('track');
  B.setBool(t, 'track/automaticallyManageBlockOffsets', managed);
  B.appendChild(page, t);
  return t;
};
const clip = (t: Tools, on: Id, length: number, color: number[]): Id => {
  const g = t.graphic('rect', 0, 0, 640, 360, color);
  t.B.appendChild(on, g);
  t.B.setDuration(g, length);
  return g;
};
const times = (B: any, l: Id[]): number[][] => l.map((x) => [r(B.getTimeOffset(x)), r(B.getDuration(x))]);
const box = (B: any, id: Id): number[] =>
  [
    B.getGlobalBoundingBoxX(id),
    B.getGlobalBoundingBoxY(id),
    B.getGlobalBoundingBoxWidth(id),
    B.getGlobalBoundingBoxHeight(id),
  ].map((v: number) => Math.round(v * 100) / 100);
const place = (B: any, id: Id): number[] =>
  [B.getPositionX(id), B.getPositionY(id), B.getWidth(id), B.getHeight(id), B.getRotation(id)].map(r);
const keys = (B: any, id: Id, p: string): unknown =>
  B.getKeyframes(id, p).map((k: any) => [
    r(k.time),
    k.value.type,
    typeof k.value.value === 'number' ? r(k.value.value) : k.value.value,
    k.easing,
  ]);
/** Keyframes the way both take them: all of them at once. */
const keysOn = (B: any, id: Id, p: string, l: (readonly [number, number, string?])[]): void =>
  B.setKeyframes(
    id,
    p,
    l.map(([time, value, type = 'Linear']) => ({
      time,
      value: { type: 'Float', value },
      easing: { type: 'Preset', preset: type },
    })),
  );
const R = [1, 0.2, 0.2];
const G = [0.2, 0.8, 0.3];
const Bl = [0.2, 0.4, 1];

export const cases: Case[] = [
  // --- time ---
  {
    name: 'track: clips follow one another',
    run: async (t) => {
      const a = track(t);
      const l = [clip(t, a, 2, R), clip(t, a, 3, G), clip(t, a, 1.5, Bl)];
      await t.settle();
      return {
        times: times(t.B, l),
        children: t.B.getChildren(a).map((c: Id) => l.indexOf(c)),
        page: r(t.B.getDuration(t.page)),
      };
    },
  },
  {
    name: 'track: a shorter clip pulls the rest along',
    run: async (t) => {
      const a = track(t);
      const l = [clip(t, a, 2, R), clip(t, a, 3, G), clip(t, a, 1, Bl)];
      t.B.setDuration(l[1], 1.25);
      await t.settle();
      return times(t.B, l);
    },
  },
  {
    name: 'track: one taken out, one put first',
    run: async (t) => {
      const a = track(t);
      const l = [clip(t, a, 2, R), clip(t, a, 3, G), clip(t, a, 1, Bl)];
      t.B.destroy(l[0]);
      t.B.insertChild(a, l[2], 0);
      await t.settle();
      return { times: times(t.B, l.slice(1)), order: t.B.getChildren(a).map((c: Id) => l.indexOf(c)) };
    },
  },
  {
    name: 'track: free clips keep their place',
    run: (t) => {
      const a = track(t, false);
      const l = [clip(t, a, 2, R), clip(t, a, 2, G)];
      t.B.setTimeOffset(l[0], 1);
      t.B.setTimeOffset(l[1], 4.5);
      t.B.setDuration(l[0], 0.5);
      return times(t.B, l);
    },
  },
  {
    name: 'cut: a clip in two',
    differs:
      'There the new piece leaves the track and lands on the page. Here a cut stays a cut: both pieces lie on the track',
    run: async (t) => {
      const a = track(t);
      const g = clip(t, a, 4, R);
      const n = clip(t, a, 2, G);
      const s = t.B.split(g, 1.5);
      await t.settle();
      return {
        times: times(t.B, [g, s, n]),
        order: t.B.getChildren(a).map((c: Id) => [g, s, n].indexOf(c)),
        same: t.B.getType(s) === t.B.getType(g),
        place: place(t.B, s),
      };
    },
  },
  {
    name: 'cut: twice, then the middle out',
    differs:
      'There the new piece leaves the track and lands on the page. Here a cut stays a cut: both pieces lie on the track',
    run: async (t) => {
      const a = track(t);
      const g = clip(t, a, 6, R);
      const s = t.B.split(g, 1);
      const u = t.B.split(s, 2);
      t.B.destroy(s);
      await t.settle();
      return { times: times(t.B, [g, u]), order: t.B.getChildren(a).map((c: Id) => [g, u].indexOf(c)) };
    },
  },
  {
    name: 'cut: a free clip off the track grid',
    run: (t) => {
      const g = t.graphic();
      t.B.setTimeOffset(g, 1);
      t.B.setDuration(g, 4);
      const s = t.B.split(g, 1.25);
      return { times: times(t.B, [g, s]), sibling: t.B.getParent(s) === t.B.getParent(g) };
    },
  },
  {
    name: 'cut: keyframes stay where they were',
    differs: 'Keyframes behind the cut are kept here, so a clip that is made longer again has them back',
    run: (t) => {
      const { B } = t;
      const g = t.graphic();
      B.setDuration(g, 4);
      keysOn(B, g, 'opacity', [
        [0, 0],
        [0.5, 1],
        [1, 0.25],
      ]);
      const s = B.split(g, 1);
      return { left: keys(B, g, 'opacity'), right: keys(B, s, 'opacity') };
    },
  },
  {
    name: 'cut: animations stay at the outer ends',
    differs: 'There both halves fade in and out, so the cut shows. Here only the outer ends do',
    run: (t) => {
      const { B } = t;
      const g = t.graphic();
      B.setDuration(g, 4);
      B.setInAnimation(g, B.createAnimation('fade'));
      B.setOutAnimation(g, B.createAnimation('fade'));
      const s = B.split(g, 2);
      const has = (x: Id): boolean[] =>
        [B.getInAnimation(x), B.getOutAnimation(x)].map((a: Id) => a !== 0 && a !== null && B.isValid(a));
      return { left: has(g), right: has(s) };
    },
  },
  {
    name: 'copy: same time, same place, next in line',
    differs: 'There the copy of a clip lands on the page. Here it goes behind it on the track',
    run: async (t) => {
      const { B } = t;
      const a = track(t);
      const g = clip(t, a, 2, R);
      const n = clip(t, a, 1, G);
      const c = B.duplicate(g);
      await t.settle();
      return { times: times(B, [g, c, n]), order: B.getChildren(a).map((x: Id) => [g, c, n].indexOf(x)) };
    },
  },
  {
    name: 'transition: clips overlap by its length',
    run: (t) => {
      const { B } = t;
      const a = track(t);
      const l = [clip(t, a, 3, R), clip(t, a, 3, G)];
      const x = B.createTransition('cross-fade');
      B.setDuration(x, 1);
      B.setTransition(l[0], x);
      return { times: times(B, l), track: r(B.getDuration(a)) };
    },
  },
  {
    name: 'page: total length of video work',
    run: (t) => {
      const a = track(t);
      clip(t, a, 2, R);
      clip(t, a, 3, G);
      return [
        r(t.B.getDuration(a)),
        r(t.B.getTotalSceneDuration?.(t.e.scene.get()) ?? t.B.getDuration(t.page)),
      ];
    },
  },
  {
    name: 'visible: at the start of a clip, not at its end',
    run: async (t) => {
      const g = t.graphic();
      const out: boolean[] = [];
      t.B.setTimeOffset(g, 1);
      t.B.setDuration(g, 2);
      for (const x of [0.5, 1, 2, 2.999, 3, 4]) {
        t.B.setPlaybackTime(t.page, x);
        await t.settle();
        out.push(t.B.isVisibleAtCurrentPlaybackTime(g));
      }
      return out;
    },
  },
  // --- place ---
  {
    name: 'place: turned, the box around it',
    run: ({ B, graphic }) => {
      const g = graphic('rect', 100, 50, 200, 100);
      B.setRotation(g, Math.PI / 6);
      return { place: place(B, g), box: box(B, g) };
    },
  },
  {
    name: 'place: scaled from a corner and from the middle',
    run: ({ B, graphic }) => {
      const a = graphic('rect', 100, 50, 200, 100);
      const b = graphic('rect', 100, 50, 200, 100);
      B.scale(a, 1.5);
      B.scale(b, 0.5, 0.5, 0.5);
      return [place(B, a), place(B, b)];
    },
  },
  {
    name: 'place: lined up and spread out',
    run: ({ B, graphic }) => {
      const l = [
        graphic('rect', 10, 10, 50, 40),
        graphic('rect', 90, 60, 80, 30),
        graphic('rect', 400, 200, 60, 60),
      ];
      B.alignVertically(l, 'Center');
      const a = l.map((x) => place(B, x));
      B.distributeHorizontally(l);
      return [a, l.map((x) => place(B, x))];
    },
  },
  {
    name: 'place: percent of the page',
    run: ({ B, graphic }) => {
      const g = graphic();
      B.setWidthMode(g, 'Percent');
      B.setWidth(g, 0.5);
      B.setPositionXMode(g, 'Percent');
      B.setPositionX(g, 0.25);
      return [box(B, g), r(B.getFrameWidth(g)), r(B.getFrameX(g))];
    },
  },
  {
    name: 'group: a box around both, and apart again',
    run: async ({ B, graphic, page, settle }) => {
      const a = graphic('rect', 100, 50, 100, 60);
      const b = graphic('rect', 300, 150, 80, 80);
      const g = B.group([a, b]);
      await settle();
      const one = { box: box(B, g), inner: [place(B, a), place(B, b)] };
      B.setPositionX(g, 0);
      await settle();
      const moved = box(B, b);
      B.ungroup(g);
      await settle();
      return { one, moved, after: [place(B, a), place(B, b)], home: B.getParent(a) === page };
    },
  },
  {
    name: 'order: to the front and to the back',
    run: ({ B, graphic, page }) => {
      const l = [graphic(), graphic(), graphic()];
      const order = (): number[] => B.getChildren(page).map((x: Id) => l.indexOf(x));
      B.bringToFront(l[0]);
      const a = order();
      B.sendToBack(l[2]);
      const b = order();
      B.bringForward(l[2]);
      return [a, b, order()];
    },
  },
  // --- keyframes ---
  {
    name: 'keyframes: values between them, by easing',
    within: 0.002,
    run: async ({ B, graphic }) => {
      const g = graphic('rect', 0, 100, 50, 50);
      const out: Record<string, number[]> = {};
      for (const e of [
        'Linear',
        'EaseIn',
        'EaseOut',
        'EaseInOut',
        'EaseInQuart',
        'EaseOutQuint',
        'EaseOutBack',
        'EaseOutSpring',
      ]) {
        keysOn(B, g, 'opacity', [
          [0, 0, e],
          [1, 1],
        ]);
        out[e] = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map((x) =>
          B.getPropertyValueAt ? r(B.getPropertyValueAt(g, 'opacity', x)) : NaN,
        );
      }
      return out;
    },
  },
  {
    name: 'keyframes: kept in order',
    run: ({ B, graphic }) => {
      const g = graphic();
      keysOn(B, g, 'opacity', [
        [0.8, 0.1],
        [0.2, 0.5],
        [0.4, 0.7],
      ]);
      return keys(B, g, 'opacity');
    },
  },
  // --- history ---
  {
    name: 'undo: one step, and redo',
    run: async ({ e, B, graphic, settle }) => {
      const g = graphic();
      e.editor.addUndoStep();
      await settle();
      B.setPositionX(g, 5);
      e.editor.addUndoStep();
      await settle();
      const a = [e.editor.canUndo(), e.editor.canRedo()];
      e.editor.undo();
      await settle();
      const x = B.getPositionX(g);
      const b = e.editor.canRedo();
      e.editor.redo();
      await settle();
      return [a, x, b, B.getPositionX(g)];
    },
  },
  // --- text ---
  {
    name: 'text: styles on a part',
    run: ({ B, page }) => {
      const t = B.create('text');
      B.appendChild(page, t);
      B.replaceText(t, 'Hello wide world');
      B.setTextColor(t, { r: 1, g: 0, b: 0, a: 1 }, 6, 10);
      B.setTextFontSize(t, 24, { from: 0, to: 5 });
      B.replaceText(t, 'big', 6, 10);
      return {
        text: B.getString(t, 'text/text'),
        sizes: B.getTextFontSizes(t),
        colors: B.getTextColors(t).length,
        at: B.getTextFontSizes(t, { from: 6, to: 9 }),
      };
    },
  },
  {
    name: 'text: case',
    run: ({ B, page }) => {
      const t = B.create('text');
      B.appendChild(page, t);
      B.replaceText(t, 'one two');
      B.setTextCase(t, 'Titlecase', 0, 3);
      return [B.getTextCases(t), B.getTextCases(t, 0, 3), B.getString(t, 'text/text')];
    },
  },
  // --- looks ---
  {
    name: 'look: a rectangle, a circle, a star',
    alike: 0.5,
    run: async ({ graphic, picture }) => {
      graphic('rect', 20, 10, 150, 90, R);
      graphic('ellipse', 220, 10, 90, 90, G);
      graphic('star', 400, 5, 100, 100, Bl);
      graphic('polygon', 60, 255, 90, 90, R);
      await picture('a');
    },
  },
  {
    name: 'look: round corners and an outline',
    alike: 0.6,
    run: async ({ B, graphic, picture }) => {
      const g = graphic('rect', 30, 20, 160, 80, R);
      for (const c of ['TL', 'TR', 'BL', 'BR']) {
        B.setFloat(B.getShape(g), `shape/rect/cornerRadius${c}`, 24);
      }
      let x = 230;
      for (const p of ['Center', 'Inner', 'Outer']) {
        const s = graphic('rect', x, 25, 80, 70, G);
        B.setStrokeEnabled(s, true);
        B.setStrokeWidth(s, 10);
        B.setStrokeColor(s, { r: 0, g: 0, b: 0, a: 1 });
        B.setStrokePosition(s, p);
        x += 130;
      }
      await picture('a');
    },
  },
  {
    name: 'look: dashes of every kind',
    alike: 1.5,
    run: async ({ B, graphic, picture }) => {
      let y = 8;
      for (const s of ['Dashed', 'DashedRound', 'Dotted', 'LongDashed', 'LongDashedRound']) {
        const g = graphic('rect', 30 + y * 2, y * 1.0, 580 - y * 4, 100 - y, R);
        B.setFillEnabled(g, false);
        B.setStrokeEnabled(g, true);
        B.setStrokeWidth(g, 4);
        B.setStrokeStyle(g, s);
        y += 18;
      }
      const g = graphic('rect', 40, 270, 400, 60);
      B.setFillEnabled(g, false);
      B.setStrokeEnabled(g, true);
      B.setStrokeWidth(g, 6);
      B.setStrokeDashArray(g, [20, 8, 4, 8]);
      B.setStrokeDashOffset(g, 5);
      await picture('a');
    },
  },
  {
    name: 'look: a shadow',
    alike: 2,
    run: async ({ B, graphic, picture }) => {
      const g = graphic('rect', 60, 20, 180, 60, G);
      B.setDropShadowEnabled(g, true);
      B.setDropShadowColor(g, { r: 0, g: 0, b: 0, a: 0.8 });
      B.setDropShadowOffsetX(g, 12);
      B.setDropShadowOffsetY(g, 12);
      B.setDropShadowBlurRadiusX(g, 12);
      B.setDropShadowBlurRadiusY(g, 12);
      await picture('a');
    },
  },
  {
    name: 'look: gradients',
    alike: 1,
    run: async ({ B, graphic, picture }) => {
      let x = 10;
      for (const k of ['linear', 'radial', 'conical']) {
        const g = graphic('rect', x, 5, 190, 105);
        const f = B.createFill(`gradient/${k}`);
        B.setGradientColorStops(f, 'fill/gradient/colors', [
          { color: { r: 1, g: 0, b: 0, a: 1 }, stop: 0 },
          { color: { r: 0, g: 0, b: 1, a: 1 }, stop: 1 },
        ]);
        if (k === 'linear') {
          B.setFloat(f, 'fill/gradient/linear/startPointX', 0);
          B.setFloat(f, 'fill/gradient/linear/startPointY', 0);
          B.setFloat(f, 'fill/gradient/linear/endPointX', 1);
          B.setFloat(f, 'fill/gradient/linear/endPointY', 1);
        } else {
          B.setFloat(f, `fill/gradient/${k}/centerPointX`, 0.5);
          B.setFloat(f, `fill/gradient/${k}/centerPointY`, 0.5);
        }
        if (k === 'radial') {
          B.setFloat(f, 'fill/gradient/radial/radius', 0.5);
        }
        B.setFill(g, f);
        x += 210;
      }
      await picture('a');
    },
  },
  {
    name: 'look: opacity and blending',
    alike: 0.6,
    run: async ({ B, graphic, picture }) => {
      graphic('rect', 0, 0, 640, 115, [0.7, 0.5, 0.3]);
      let x = 10;
      for (const m of [
        'Multiply',
        'Screen',
        'Overlay',
        'Difference',
        'ColorDodge',
        'SoftLight',
        'Luminosity',
      ]) {
        const g = graphic('rect', x, 10, 70, 90, [0.3, 0.6, 0.8]);
        B.setBlendMode(g, m);
        x += 85;
      }
      const g = graphic('rect', 100, 260, 200, 80, Bl);
      B.setOpacity(g, 0.4);
      await picture('a');
    },
  },
  {
    name: 'look: shapes that are turned, flipped and slanted',
    alike: 0.6,
    run: async ({ B, graphic, picture }) => {
      const g = graphic('rect', 100, 260, 160, 60, G);
      B.setRotation(g, 0.3);
      const s = graphic('star', 400, 250, 100, 100, R);
      B.setRotation(s, -0.7);
      B.setFlipVertical(s, true);
      await picture('a');
    },
  },
  {
    name: 'look: path modifiers',
    alike: 1.5,
    run: async ({ B, graphic, picture }) => {
      const make = B.createModifier ?? B.createShapeModifier;
      const put = (g: Id, m: Id): void =>
        (B.appendModifier ?? B.appendShapeModifier).call(B, B.getShape(g), m);
      const one = (x: number, y: number, kind: string, o: Record<string, number>, shape = 'rect'): void => {
        const g = graphic(shape, x, y, 90, 80, R);
        const m = make.call(B, kind);
        for (const [k, v] of Object.entries(o)) {
          B.setFloat(m, `modifier/${kind}/${k}`, v);
        }
        put(g, m);
      };
      one(30, 20, 'offset', { amount: 8 });
      one(160, 20, 'offset', { amount: -10 });
      one(290, 20, 'round_corners', { radius: 20 });
      one(420, 20, 'pucker_bloat', { amount: 0.3 });
      one(530, 20, 'pucker_bloat', { amount: -0.3 });
      one(360, 265, 'round_corners', { radius: 12 }, 'star');
      await picture('a');
    },
  },
  {
    name: 'look: twist and zigzag',
    alike: 1.5,
    differs:
      'Twist turns the middle here and the outside there; zigzag starts its teeth at another point of the outline',
    run: async ({ B, graphic, picture }) => {
      const g = graphic('rect', 40, 265, 90, 80, R);
      const m = B.createModifier('twist');
      B.setFloat(m, 'modifier/twist/angle', 1);
      B.appendModifier(B.getShape(g), m);
      const h = graphic('rect', 200, 265, 90, 80, R);
      const z = B.createModifier('zigzag');
      B.setFloat(z, 'modifier/zigzag/size', 6);
      B.setFloat(z, 'modifier/zigzag/ridges', 4);
      B.appendModifier(B.getShape(h), z);
      await picture('a');
    },
  },
  {
    name: 'look: blurs',
    alike: 3,
    run: async ({ B, page, graphic, picture }) => {
      let x = 5;
      for (const [k, o] of [
        ['uniform', { intensity: 0.5 }],
        ['linear', { blurRadius: 20 }],
        ['mirrored', { blurRadius: 20, size: 20, gradientSize: 20 }],
        ['radial', { blurRadius: 20, radius: 10, gradientRadius: 30 }],
      ] as const) {
        const g = graphic('rect', x, 5, 150, 105);
        const f = B.createFill('stripe');
        B.setColor(f, 'fill/stripe/color', { r: 0.1, g: 0.2, b: 0.8, a: 1 });
        B.setFill(g, f);
        const b = B.createBlur(k);
        for (const [n, v] of Object.entries(o)) {
          B.setFloat(b, `blur/${k}/${n}`, v);
        }
        B.setBlur(g, b);
        B.setBlurEnabled(g, true);
        x += 158;
      }
      void page;
      await picture('a');
    },
  },
  {
    name: 'look: animations on their way in',
    alike: 1,
    run: async ({ B, graphic, picture }) => {
      let x = 10;
      for (const k of ['slide', 'fade', 'zoom', 'grow', 'wipe', 'pan', 'spin', 'pop', 'crop_zoom']) {
        const g = graphic('rect', x, 25, 55, 55, R);
        const a = B.createAnimation(k);
        B.setDuration(a, 1);
        if (B.findAllProperties(a).includes('animationEasing')) {
          B.setEnum(a, 'animationEasing', 'Linear');
        }
        B.setInAnimation(g, a);
        x += 70;
      }
      await picture('quarter', 0.25);
      await picture('half', 0.5);
      await picture('done', 1.5);
    },
  },
  ...[
    'cross-fade',
    'fade-to-black',
    'push',
    'slide',
    'wipe',
    'color-wipe',
    'line-wipe',
    'two-stripes',
    'clock-wipe',
    'splice',
    'diagonal-splice',
    'chop',
    'stack',
    'cross-zoom',
    'cross-blur',
    'cross-spin',
    'gradient-fade',
  ].map((k): Case => ({
    name: `transition: ${k}`,
    alike: 2,
    run: async (t) => {
      const { B } = t;
      const a = track(t);
      const make = (c: number[], d: number[]): Id => {
        const g = clip(t, a, 2, c);
        const f = B.createFill('gradient/linear');
        B.setGradientColorStops(f, 'fill/gradient/colors', [
          { color: { r: c[0], g: c[1], b: c[2], a: 1 }, stop: 0 },
          { color: { r: d[0], g: d[1], b: d[2], a: 1 }, stop: 1 },
        ]);
        B.setFloat(f, 'fill/gradient/linear/startPointX', 0);
        B.setFloat(f, 'fill/gradient/linear/endPointX', 1);
        B.setFill(g, f);
        return g;
      };
      const l = [make(R, [1, 0.8, 0.2]), make(Bl, G)];
      const x = B.createTransition(k);
      B.setDuration(x, 1);
      B.setTransition(l[0], x);
      await t.picture('early', 1.25);
      await t.picture('middle', 1.5);
      await t.picture('late', 1.75);
    },
  })),
];
