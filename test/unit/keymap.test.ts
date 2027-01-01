import { describe, expect, it } from 'vitest';
import {
  chordsOf,
  KEY_IDS,
  KEY_PRESETS,
  Keymap,
  normalizeKeys,
  showKeys,
} from '../../src/editor/state/keymap';
const press = (key: string, code: string, o = {}) =>
  chordsOf({ key, code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...o });
describe('key sets', () => {
  for (const { id } of KEY_PRESETS) {
    for (const mac of [true, false]) {
      it(`${id} never gives one key to two commands (${mac ? 'Mac' : 'PC'})`, () => {
        const m = new Keymap(mac);
        const seen = new Map<string, string>();
        const twice: string[] = [];
        m.use(id);
        for (const k of KEY_IDS) {
          for (const c of m.keys(k)) {
            if (seen.has(c)) {
              twice.push(`${c}: ${seen.get(c)}, ${k}`);
            }
            seen.set(c, k);
          }
        }
        expect(twice).toEqual([]);
      });
    }
  }
  it('match the editors they are named after', () => {
    const m = new Keymap(true);
    const at = (preset: 'premiere' | 'fcp7' | 'fcpx' | 'avid', keys: string) => {
      m.use(preset);
      return m.find(normalizeKeys(keys, true));
    };
    expect([at('premiere', 'Cmd+K'), at('premiere', 'N'), at('premiere', '\\'), at('premiere', 'S')]).toEqual(
      ['selection.split', 'tool.roll', 'timeline.zoom.fit', 'snap.toggle'],
    );
    expect([at('fcpx', 'Cmd+B'), at('fcpx', 'W'), at('fcpx', 'D'), at('fcpx', 'Alt+[')]).toEqual([
      'selection.split',
      'source.insert',
      'source.overwrite',
      'timeline.trim-head',
    ]);
    expect([at('fcp7', 'Ctrl+V'), at('fcp7', 'F9'), at('fcp7', 'F10'), at('fcp7', 'Shift+Z')]).toEqual([
      'selection.split',
      'source.insert',
      'source.overwrite',
      'timeline.zoom.fit',
    ]);
    expect([
      at('avid', 'V'),
      at('avid', 'B'),
      at('avid', 'Z'),
      at('avid', 'X'),
      at('avid', 'Escape'),
    ]).toEqual(['source.insert', 'source.overwrite', 'timeline.lift', 'timeline.extract', 'source.toggle']);
  });
  it('know where a program has other keys on Windows than on a Mac', () => {
    const at = (mac: boolean, keys: string) => new Keymap(mac).find(normalizeKeys(keys, mac));
    expect([
      at(false, 'Alt+ArrowLeft'),
      at(false, 'Ctrl+ArrowLeft'),
      at(false, 'Ctrl+Shift+X'),
      at(true, 'Cmd+ArrowLeft'),
      at(true, 'Alt+ArrowLeft'),
      at(true, 'Alt+X'),
    ]).toEqual([
      'nudge.left',
      'trim.back',
      'timeline.clear-range',
      'nudge.left',
      'trim.back',
      'timeline.clear-range',
    ]);
    expect(['A', 'Shift+A', 'E', 'R', '[', ']', 'G', 'D', 'H', 'Z', 'T'].map((k) => at(true, k))).toEqual([
      'tool.forward',
      'tool.backward',
      'timeline.extend',
      'tool.rate',
      'audio.softer',
      'audio.louder',
      'audio.gain-window',
      'selection.at-playhead',
      'tool.hand',
      'tool.zoom',
      'tool.type',
    ]);
  });
  it('keep paste on a PC, where the Mac Control key is not there', () => {
    const m = new Keymap(false);
    m.use('fcp7');
    expect(m.find('ctrl+v')).toBe('paste');
    expect(m.find('alt+v')).toBe('selection.split');
  });
});
describe('own keys', () => {
  it('take a key from whatever had it, and give it back', () => {
    const m = new Keymap(true);
    expect(m.bind('selection.split', ['S'])).toEqual(['snap.toggle']);
    expect(m.find('s')).toBe('selection.split');
    expect(m.keys('snap.toggle')).toEqual([]);
    expect(m.changed('snap.toggle')).toBe(true);
    m.reset('snap.toggle');
    expect(m.find('s')).toBe('snap.toggle');
    expect(m.keys('selection.split')).toEqual([]);
    m.reset();
    expect(m.find('meta+k')).toBe('selection.split');
    expect(KEY_IDS.some((id) => m.changed(id))).toBe(false);
  });
  it('survive being saved', () => {
    const a = new Keymap(true);
    const b = new Keymap(true);
    a.bind('tool.razor', ['Shift+C', 'F5']);
    b.use(a.preset, JSON.parse(JSON.stringify(a.own)));
    expect(b.keys('tool.razor')).toEqual(['shift+c', 'f5']);
  });
  it('reject what does not exist', () => {
    const m = new Keymap();
    expect(() => m.bind('nope' as never, ['x'])).toThrow(/no command/);
    expect(() => m.use('vegas' as never)).toThrow(/no key set/);
  });
});
describe('events', () => {
  it('are read by the key itself when Option or Shift change what is typed', () => {
    expect(press('≈', 'KeyX', { altKey: true })).toContain('alt+x');
    expect(press('@', 'Digit2', { shiftKey: true })).toContain('shift+2');
    expect(press(' ', 'Space')).toEqual(['space']);
  });
  it('are shown the way each system writes them', () => {
    expect(showKeys('meta+shift+k', true)).toBe('⇧⌘K');
    expect(showKeys('ctrl+shift+k', false)).toBe('Ctrl+Shift+K');
    expect(showKeys('r r', true)).toBe('R R');
  });
});
