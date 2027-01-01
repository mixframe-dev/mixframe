import { describe, expect, it } from 'vitest';
import { group } from '../../src/scene/captions/captions';
import {
  glyphsOf,
  markersOf,
  moved,
  parseCues,
  restyle,
  retime,
  spread,
  valuesIn,
  wordsOf,
  writeCues,
} from '../../src/scene/text/rich-text';
import { layoutRich } from '../../src/render/rich';
import { r3, sound, world } from './helpers/world';

const RED = { r: 1, g: 0, b: 0, a: 1 };
const WHITE = { r: 1, g: 1, b: 1, a: 1 };
const said = (s: string, from = 0, each = 0.4) =>
  s.split(' ').map((text, i) => ({ text, start: from + i * each, end: from + (i + 0.9) * each }));

describe('styles on part of a text', () => {
  it('stay with their letters through edits', () => {
    const r = restyle([], 6, 11, { weight: 'heavy' });
    expect(moved(r, 0, 0, 3)).toEqual([{ from: 9, to: 14, weight: 'heavy' }]);
    expect(moved(r, 8, 8, 2)).toEqual([{ from: 6, to: 13, weight: 'heavy' }]);
    expect(moved(r, 0, 8, 0)).toEqual([{ from: 0, to: 3, weight: 'heavy' }]);
    expect(moved(r, 11, 11, 4)).toEqual([{ from: 6, to: 15, weight: 'heavy' }]);
    expect(moved(r, 6, 11, 0)).toEqual([]);
  });
  it('split, join and clear', () => {
    let r = restyle([], 0, 10, { color: RED });
    r = restyle(r, 4, 6, { weight: 'bold' });
    expect(r.map((x) => [x.from, x.to])).toEqual([
      [0, 4],
      [4, 6],
      [6, 10],
    ]);
    r = restyle(r, 0, 10, { weight: undefined });
    expect(r).toEqual([{ from: 0, to: 10, color: RED }]);
    expect(valuesIn(r, 5, 15, 'color', WHITE)).toEqual([RED, WHITE]);
  });
  it('through the API, with whole-text values kept simple', async () => {
    const w = await world();
    const { B } = w;
    const t = B.create('text', true);
    B.setFill(t, B.createFill('color', true));
    B.replaceText(t, 'Hello big world');
    B.setTextColor(t, RED, 6, 9);
    B.setTextFontSize(t, 192, {}, 6, 9);
    B.toggleTextDecorationUnderline(t, 0, 5);
    B.setTextCase(t, 'Uppercase', 10, 15);
    expect(B.getTextColors(t)).toHaveLength(2);
    expect(B.getTextColors(t, 6, 9)).toEqual([RED]);
    expect(B.getTextFontSizes(t, {}, 6, 9)).toEqual([192]);
    expect(B.getTextDecorations(t)).toEqual([{ lines: ['Underline'] }, { lines: ['None'] }]);
    expect(B.getTextCases(t, 10, 15)).toEqual(['Uppercase']);
    expect(B.getTextRuns(t).map((r) => r.text)).toEqual(['Hello', ' ', 'big', ' ', 'world']);
    // The relative size follows the text when it is scaled.
    B.setFloat(t, 'text/fontSize', 48);
    expect(B.getTextFontSizes(t, {}, 6, 9)).toEqual([96]);
    B.setTextColor(t, WHITE);
    expect(B.getTextColors(t)).toEqual([WHITE]);
    expect(B.getTextFontSizes(t)).toHaveLength(2);
    B.replaceText(t, 'Hello very big world');
    expect(B.getTextFontSizes(t, {}, 11, 14)).toEqual([96]);
    expect(B.getTextCases(t, 15, 20)).toEqual(['Uppercase']);
    B.setTextCursorRange({ from: 0, to: 5 }, t);
    B.setTextFontWeight(t, 'heavy');
    B.setTextCursorRange(null);
    expect(B.getTextFontWeights(t, 0, 5)).toEqual(['heavy']);
    expect(B.getTextFontWeights(t)).toHaveLength(2);
    expect(() => B.setTextFontWeight(t, 'chunky', 0, 2)).toThrow(/not valid/);
    expect(() => B.setTextFontSize(t, -1)).toThrow();
    const saved = await w.engine.scene.saveToString();
    expect(saved).not.toContain('undefined');
  });
  it('draws capitals, variables and lists', () => {
    expect(
      glyphsOf('hi {{name}}, straße', { name: 'ada' }, [], 'Uppercase')
        .map((g) => g.text)
        .join(''),
    ).toBe('HI ADA, STRASSE');
    expect(
      glyphsOf('the long-way home', {}, [], 'Titlecase')
        .map((g) => g.text)
        .join(''),
    ).toBe('The Long-Way Home');
    expect(
      markersOf(6, [
        { style: 'Ordered', level: 0 },
        { style: 'Ordered', level: 1 },
        { style: 'Ordered', level: 1 },
        { style: 'Ordered', level: 0 },
        null,
        { style: 'Ordered', level: 0 },
      ]),
    ).toEqual(['1.', '1.', '2.', '2.', null, '1.']);
  });
  it('gives new lines the list of the line they came from', async () => {
    const { B } = await world();
    const t = B.create('text', true);
    B.replaceText(t, 'one\ntwo');
    B.setTextListStyle(t, 'Unordered', 0);
    B.replaceText(t, 'one\n\ntwo');
    B.replaceText(t, 'one\nand\ntwo');
    expect([0, 1, 2].map((i) => B.getTextListStyle(t, i))).toEqual(['Unordered', 'Unordered', 'None']);
    B.replaceText(t, 'one\ntwo');
    expect([0, 1].map((i) => B.getTextListStyle(t, i))).toEqual(['Unordered', 'None']);
    expect(() => B.setTextListStyle(t, 'Ordered', 5)).toThrow(/2 paragraphs/);
  });
  it('lays out every letter once, inside the line', () => {
    const base = {
      fontFamily: 'x',
      fontSize: 100,
      lineHeight: 120,
      letterSpacing: 0,
      align: 'center' as const,
    };
    const src = {
      text: 'Hello big wide world\n\nBye',
      variables: {},
      runs: [{ from: 6, to: 9, size: 2 }],
      lists: [],
      case: 'Normal' as const,
      lines: { underline: false, strikethrough: false, overline: false },
    };
    const l = layoutRich(src, base, 700, false);
    const all = layoutRich(src, base, 700, true);
    expect(l.pieces.filter((p) => p.word >= 0).map((p) => p.text)).toEqual([
      'Hello',
      'big',
      'wide',
      'world',
      'Bye',
    ]);
    expect(l.width).toBeLessThanOrEqual(700);
    expect(l.rows).toBeGreaterThan(3);
    expect(
      all.pieces
        .filter((p) => p.text.trim())
        .map((p) => p.text)
        .join(''),
    ).toBe('HellobigwideworldBye');
    expect(all.height).toBeCloseTo(l.height);
    expect(
      layoutRich({ ...src, text: 'Donaudampfschifffahrt' }, base, 300, false).pieces.every(
        (p) => p.width <= 300,
      ),
    ).toBe(true);
  });
});

describe('word times', () => {
  it('survive corrections', () => {
    const t = spread(wordsOf('this is grate stuff'), 0, 4);
    const fixed = retime(t, 'this is grate stuff', 'this is great stuff');
    expect(fixed.map((x) => [x.start, x.end])).toEqual(t.map((x) => [x.start, x.end]));
    const more = retime(t, 'this is grate stuff', 'this is really great stuff');
    expect(more).toHaveLength(5);
    expect(more[4]!.start).toBe(t[3]!.start);
    expect(more[2]!.start).toBeCloseTo(t[2]!.start);
    expect(more[3]!.end).toBeCloseTo(t[2]!.end);
    const less = retime(t, 'this is grate stuff', 'this stuff');
    expect(less.map((x) => x.start)).toEqual([t[0]!.start, t[3]!.start]);
    expect(retime(t, 'this is grate stuff', '')).toEqual([]);
    for (let i = 1; i < more.length; i++) {
      expect(more[i]!.start).toBeGreaterThanOrEqual(more[i - 1]!.start);
    }
  });
  it('group into captions by length, pauses and sentences', () => {
    const cues = group([...said('One two three.'), ...said('Four five', 1.3), ...said('six', 5)]);
    expect(cues.map((c) => c.text)).toEqual(['One two three.', 'Four five', 'six']);
    expect(group(said('a b c d e'), { words: 2 }).map((c) => c.text)).toEqual(['a b', 'c d', 'e']);
  });
});

describe('subtitle files', () => {
  it('read what other tools write', () => {
    const srt =
      '\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i> there\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nTwo\r\nlines\r\n';
    expect(parseCues(srt)).toEqual([
      { start: 1, end: 2.5, text: 'Hello there' },
      { start: 3, end: 4, text: 'Two\nlines' },
    ]);
    const vtt = parseCues(
      'WEBVTT\n\nNOTE x\n\nintro\n00:01.000 --> 00:03.000 align:start\nTom &amp; <00:01.500>Jerry <00:02.000><c>run</c>\n',
    );
    expect(vtt[0]!.text).toBe('Tom & Jerry run');
    expect(vtt[0]!.words!.map((w) => [w.text, w.start])).toEqual([
      ['Tom', 1],
      ['&', expect.any(Number)],
      ['Jerry', 1.5],
      ['run', 2],
    ]);
  });
  it('come back the same', () => {
    const cues = group(said('Tom & Jerry <3 you, every single day of the year', 3661.2), { words: 4 });
    for (const f of ['srt', 'vtt'] as const) {
      expect(parseCues(writeCues(cues, f)).map((c) => [r3(c.start), r3(c.end), c.text])).toEqual(
        cues.map((c) => [r3(c.start), r3(c.end), c.text]),
      );
    }
    expect(parseCues(writeCues(cues, 'vtt', true))[0]!.words!.map((w) => [w.text, r3(w.start)])).toEqual(
      cues[0]!.words!.map((w) => [w.text, r3(w.start)]),
    );
  });
});

describe('caption tracks', () => {
  it('make, style, split, join and undo', async () => {
    const w = await world();
    const { B, E, engine, ev } = w;
    const K = E.captions;
    const { track, clips } = K.add(group(said('the quick brown fox jumps over'), { words: 3 }), {
      style: 'karaoke',
    });
    engine.editor.addUndoStep();
    expect(K.tracks()).toEqual([track]);
    expect(B.findByType('caption')).toHaveLength(2);
    expect(K.styleOf(track)).toBe('karaoke');
    expect(B.getEnum(clips[0]!, 'text/highlight/mode')).toBe('Spoken');
    const right = K.split(clips[0]!, { letter: 4 });
    expect([clips[0]!, right].map((c) => B.getString(c, 'text/text'))).toEqual(['the', 'quick brown']);
    expect(B.getTextTimings(right)[0]!.from).toBe(0);
    expect(ev.start(right) + B.getTextTimings(right)[0]!.start).toBeCloseTo(0.4);
    expect(() => K.split(right, { letter: 0 })).toThrow();
    K.merge(right);
    expect(B.getString(clips[0]!, 'text/text')).toBe('the quick brown');
    expect(K.cues(track)[0]!.words!.map((x) => [x.text, r3(x.start)])).toEqual([
      ['the', 0],
      ['quick', 0.4],
      ['brown', 0.8],
    ]);
    K.style('punch', track);
    expect(B.getEnum(clips[1]!, 'text/case')).toBe('Uppercase');
    K.style('clean', track);
    expect(B.getEnum(clips[1]!, 'text/case')).toBe('Normal');
    expect(B.getInAnimation(clips[1]!)).toBeNull();
    B.setTextFontSize(clips[1]!, 99);
    B.setPosition(clips[1]!, 100, 40);
    K.match(clips[1]!);
    expect(B.getTextFontSizes(clips[0]!)).toEqual([99]);
    expect(ev.bounds(clips[0]!, 0.1).y).toBeCloseTo(40);
    const n = K.regroup(track, { words: 1 });
    expect(n).toHaveLength(6);
    expect(K.cues(track).map((c) => r3(c.start))).toEqual([0, 0.4, 0.8, 1.2, 1.6, 2]);
    engine.editor.addUndoStep();
    sound(w);
    engine.editor.undo();
    expect(K.list(track)).toHaveLength(2);
    expect(K.styleOf(track)).toBe('karaoke');
  });
  it('keep words where they are spoken when the start is pulled in', async () => {
    const { B, E, engine } = await world();
    const {
      track,
      clips: [c],
    } = E.captions.add([{ start: 1, end: 4, text: 'a b c' }]);
    engine.editor.addUndoStep();
    const before = E.captions.cues(track)[0]!.words!.map((x) => r3(x.start));
    B.setTimeOffset(c!, 1.5);
    B.setDuration(c!, 2.5);
    engine.editor.addUndoStep();
    expect(E.captions.cues(track)[0]!.words!.map((x) => r3(x.start))).toEqual(before);
    B.setTimeOffset(c!, 3);
    engine.editor.addUndoStep();
    expect(E.captions.cues(track)[0]!.words![0]!.start).toBeCloseTo(before[0]! + 1.5);
  });
  it('never overlap, whatever the file says', async () => {
    const w = await world();
    const { track } = w.E.captions.add([
      { start: 0, end: 5, text: 'a' },
      { start: 1, end: 3, text: 'b' },
      { start: 1.1, end: 1.2, text: 'c' },
    ]);
    w.engine.editor.addUndoStep();
    sound(w);
    const q = w.E.captions.cues(track);
    for (let i = 1; i < q.length; i++) {
      expect(q[i]!.start).toBeGreaterThanOrEqual(q[i - 1]!.end - 1e-6);
    }
  });
});
