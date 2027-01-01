import { describe, expect, it } from 'vitest';
import {
  FEATURES,
  featureOfCommand,
  inPreset,
  labelOfFeature,
  partShows,
  type Feature,
} from '../../src/editor/state/presets';
import { world } from './helpers/world';

describe('presets', () => {
  it('Default keeps to media, titles and looks', () => {
    for (const f of ['audio', 'shapes', 'animations'] as const) {
      expect([inPreset(f, 'default'), inPreset(f, 'advanced')], f).toEqual([false, true]);
    }
    expect(inPreset('bins', 'default')).toBe(true);
    expect(inPreset('bins', 'minimal')).toBe(false);
  });
  it('each contain the one before', () => {
    for (const f of FEATURES) {
      if (inPreset(f, 'minimal') && f !== 'audio') {
        expect(inPreset(f, 'default'), f).toBe(true);
      }
      if (inPreset(f, 'default')) {
        expect(inPreset(f, 'advanced'), f).toBe(true);
      }
      expect(labelOfFeature(f)).toBeTruthy();
    }
  });
  it('always show parts a host adds', () => {
    for (const level of [0, 1, 2]) {
      expect(partShows('acme.captions.dock', 'mine', level, () => false)).toBe(true);
    }
  });
  it('hide a gathered button once everything in it is off', () => {
    const only =
      (f: Feature | null) =>
      (x: Feature): boolean =>
        x === f;
    expect(partShows('nle.dock.looks', undefined, 1, only('transitions'))).toBe(true);
    expect(partShows('nle.dock.looks', undefined, 1, only(null))).toBe(false);
    expect(partShows('nle.dock.looks', undefined, 2, () => true)).toBe(false);
  });
  it('file commands under features that exist', async () => {
    const w = await world();
    const found = w.C.list()
      .map((c) => featureOfCommand(c.id))
      .filter(Boolean);
    expect(found.length).toBeGreaterThan(30);
    for (const f of found) {
      expect(FEATURES).toContain(f);
    }
  });
});
