import { describe, expect, it } from 'vitest';
import { shot, track, world } from './helpers/world';
const A = 'https://m.test/a.mp4';
const B = 'https://m.test/b.mp4';
describe('bins', () => {
  it('hold media and sequences, nest, and lose nothing when deleted', async () => {
    const w = await world();
    const {
      E: { bins: X },
      C,
    } = w;
    const day = await C.run<number>('bin.create', { name: 'Day 1' });
    const cam = await C.run<number>('bin.create', { name: 'A cam', parent: day, items: [A] });
    await C.run('bin.put', { items: [B, `sequence:${w.page}`], bin: cam });
    expect(X.of(B)).toBe(cam);
    expect(X.path(cam).map((b) => b.name)).toEqual(['Day 1', 'A cam']);
    await expect(C.run('bin.move', { bin: day, parent: cam })).rejects.toThrow(/inside itself/);
    await expect(C.run('bin.put', { items: [A], bin: 99 })).rejects.toThrow(/no bin 99/);
    expect(await C.run('bin.create', { name: 'Day 1' })).toBe(3);
    expect(X.list()[2]!.name).toBe('Day 1 2');
    await C.run('bin.delete', { bin: cam });
    expect(X.of(A)).toBe(day);
    await C.run('bin.delete', { bin: day });
    expect(X.of(A)).toBeNull();
    w.engine.editor.undo();
    w.engine.editor.undo();
    expect(X.of(A)).toBe(cam);
    await C.run('bin.move', { bin: cam });
    expect(X.path(cam)).toHaveLength(1);
    await C.run('bin.rename', { bin: cam, name: 'Selects' });
    await C.run('media.rename', { uri: A, name: 'Hero' });
    await C.run('media.rename', { uri: `sequence:${w.page}`, name: 'Trailer' });
    const o = await world();
    await o.engine.scene.loadFromString(await w.engine.scene.saveToString());
    expect(o.E.bins.of(A)).toBe(cam);
    expect(o.E.bins.names()).toEqual({ [A]: 'Hero' });
    expect(o.E.sequences.list()[0]!.name).toBe('Trailer');
    expect(await o.C.run('bin.list')).toContainEqual({
      id: cam,
      name: 'Selects',
      parent: null,
      items: expect.arrayContaining([A, B]),
    });
    X.carry(A, 'https://m.test/new.mp4');
    expect(X.of('https://m.test/new.mp4')).toBe(cam);
    expect(X.of(A)).toBeNull();
  });
});
describe('notes on media', () => {
  it('add up, clear, follow a relinked file and are saved', async () => {
    const w = await world();
    const X = w.E.bins;
    await w.C.run('media.annotate', { items: [A, B], label: 'rose', tags: ['sea'], good: true });
    await w.C.run('media.annotate', { items: [A], comment: 'Best one', tags: [] });
    expect(await w.C.run('media.notes')).toEqual({
      [A]: { label: 'rose', good: true, comment: 'Best one' },
      [B]: { label: 'rose', tags: ['sea'], good: true },
    });
    X.note([B], { good: null, label: '', tags: null });
    expect(X.notes()[B]).toBeUndefined();
    const id = X.addField('Mood');
    X.note([A], { own: { [id]: 'Calm' } });
    expect(X.fields()).toEqual([{ id, name: 'Mood' }]);
    X.carry(A, 'https://m.test/n.mp4');
    const o = await world();
    await o.engine.scene.loadFromString(await w.engine.scene.saveToString());
    expect(o.E.bins.notes()['https://m.test/n.mp4']).toEqual({
      label: 'rose',
      good: true,
      comment: 'Best one',
      own: { [id]: 'Calm' },
    });
    X.removeField(id);
    expect(X.fields()).toEqual([]);
    await expect(w.C.run('media.annotate', { items: [A], label: 'plaid' })).rejects.toThrow();
  });
});
describe('a picture and its sound', () => {
  it('find each other again after being unlinked', async () => {
    const w = await world();
    const v = track(w);
    const a = track(w);
    const l = track(w);
    const p = shot(w, v, 2, 4, { trim: 1 });
    const s = shot(w, a, 2, 4, { trim: 1, audio: true, uri: 'https://m.test/v.mp4' });
    const off = shot(w, l, 1, 9, { trim: 6, audio: true, uri: 'https://m.test/v.mp4' });
    const C = w.E.cuts;
    expect(C.partner(p)).toBe(s);
    expect(C.partner(s)).toBe(p);
    expect(C.partner(off)).toBe(p);
    C.link([p, s]);
    expect(C.partner(p)).toBeNull();
    expect(C.partner(off)).toBeNull();
    C.unlink([p]);
    expect(C.partner(s)).toBe(p);
  });
});
