import { afterEach, describe, expect, it, vi } from 'vitest';
import { contrast, readTheme, rgbOf, variablesOf } from '../../src/editor/theme/theme';
afterEach(() => vi.restoreAllMocks());
describe('theme', () => {
  it('reads names, objects, their JSON and functions', () => {
    expect(readTheme('light')).toEqual({ mode: 'light' });
    expect(readTheme({ accent: 'red' })).toEqual({ accent: 'red' });
    expect(readTheme('{"accent":"#123456"}')).toEqual({ accent: '#123456' });
    expect(readTheme(() => 'dark')).toEqual({ mode: 'dark' });
  });
  it('says what is wrong', () => {
    expect(() => readTheme('sepia')).toThrow('There is no theme "sepia"');
    expect(() => readTheme('{oops')).toThrow('not valid JSON');
    expect(() => readTheme({ mode: 'dim' } as never)).toThrow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    readTheme({ acent: 'red', dark: { sirface: 'red' } } as never);
    expect(warn).toHaveBeenCalledTimes(2);
  });
  it('sets only what was given', () => {
    expect(variablesOf({}, false)).toEqual({});
    expect(variablesOf({ radius: 4, fontSize: '1rem', clips: { video: '#123' } }, false)).toEqual({
      '--nle-radius': '4px',
      '--nle-font-size': '1rem',
      '--nle-clip-video': '#123',
    });
  });
  it('light and dark add to what both share', () => {
    const t = {
      accent: '#111111',
      clips: { text: 'red' },
      light: { accent: '#222222' },
      dark: { clips: { audio: 'blue' } },
    };
    expect(variablesOf(t, true)['--nle-accent']).toBe('#222222');
    const d = variablesOf(t, false);
    expect([d['--nle-accent'], d['--nle-clip-text'], d['--nle-clip-audio']]).toEqual([
      '#111111',
      'red',
      'blue',
    ]);
  });
  it('puts readable text on any accent', () => {
    for (let i = 0; i < 400; i++) {
      const c = `#${Math.floor((i * 41941) % 16777216)
        .toString(16)
        .padStart(6, '0')}`;
      const ink = variablesOf({ accent: c }, false)['--nle-on-accent']!;
      expect(contrast(c, ink), c).toBeGreaterThan(4.3);
    }
    expect(variablesOf({ accent: '#fff', onAccent: 'pink' }, false)['--nle-on-accent']).toBe('pink');
  });
  it('works the other greys out from a background alone', () => {
    const v = variablesOf({ background: '#001' }, false);
    expect(Object.keys(v).sort()).toEqual(['--nle-ground', '--nle-hover', '--nle-raised', '--nle-surface']);
    expect(variablesOf({ background: '#001', surface: '#113' }, false)['--nle-surface']).toBe('#113');
  });
  it('reads color notations', () => {
    expect(rgbOf('#f00')).toEqual([1, 0, 0]);
    expect(rgbOf('rgb(0, 255, 0)')).toEqual([0, 1, 0]);
    expect(rgbOf('var(--x)')).toBe(null);
  });
});
