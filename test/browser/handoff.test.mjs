/** Timelines out to other editors and back, with real files. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function handoff({ test, open, ev, near, clip, shot, page, out }) {
  const P = () => page();
  const cam = join(out, 'A001_C001.mov');
  const wav = join(out, 'Room tone.wav');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=640x360:r=24000/1001:d=6',
    '-f',
    'lavfi',
    '-i',
    'sine=f=440:d=6',
    '-ac',
    '2',
    '-timecode',
    '01:02:03:04',
    '-metadata:s:v',
    'reel_name=A001',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-g',
    '12',
    cam,
  ]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=8', wav]);
  const pick = async (go, files) => {
    const c = P().waitForEvent('filechooser');
    await go();
    await (await c).setFiles(files);
  };
  const media = () =>
    ev(() =>
      editor.edits.interchange.media
        .list()
        .map((e) => [
          e.name,
          e.offline,
          e.reel ?? null,
          e.start === undefined ? null : Math.round(e.start * 1000) / 1000,
          e.fps ? Math.round(e.fps * 1000) / 1000 : null,
          e.channels ?? null,
          e.clips.length,
        ]),
    );
  const cuts = () =>
    ev(() =>
      editor.edits.cuts.tracks().map((t) =>
        editor.edits.cuts.clips(t).map((c) => {
          const e = editor.engine.runtime.evaluator;
          const m = editor.edits.mediaOf(c);
          return [B.getName(c), e.start(c), e.duration(c), m === null ? 0 : B.getTrimOffset(m)].map((v) =>
            typeof v === 'number' ? Math.round(v * 100) / 100 : v,
          );
        }),
      ),
    );
  const look = (t) =>
    ev(async (t) => {
      const b = await createImageBitmap(
        await B.export(S.getCurrentPage(), { targetWidth: 192, targetHeight: 108, time: t }),
      );
      const c = new OffscreenCanvas(192, 108).getContext('2d');
      c.drawImage(b, 0, 0);
      return [...c.getImageData(0, 0, 192, 108).data];
    }, t);
  const apart = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  let zip;
  let before;
  let pictures;

  await test('reads names, timecode and reels from uploads', async () => {
    await open('?empty');
    await ev(async () => {
      const t = B.findByType('track');
      for (const x of t) {
        B.destroy(x);
      }
    });
    const add = async (path, type) => {
      const d = readFileSync(path).toString('base64');
      await ev(
        async ([d, name, type]) => {
          const f = new File([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], name, { type });
          const def = await editor.utils.store(f);
          await editor.commands.run('clip.media', { uri: def.meta.uri, kind: type.split('/')[0] });
        },
        [d, path.split('/').pop(), type],
      );
    };
    await add(cam, 'video/quicktime');
    await ev(() => B.setPlaybackTime(S.getCurrentPage(), 0));
    await add(wav, 'audio/wav');
    for (let i = 0; i < 40 && (await media())[0]?.[2] == null; i++) {
      await P().waitForTimeout(150);
    }
    assert.deepEqual(
      (await media()).map((m) => m.slice(0, 6)),
      [
        ['A001_C001.mov', false, 'A001', 3726.89, 23.976, 2],
        ['Room tone.wav', false, null, null, null, 1],
      ],
    );
    // Two shots from the one file, the second smaller, with a dissolve between them.
    await ev(async () => {
      B.setFloat(S.get(), 'scene/frameRate', 23.976);
      const E = editor.edits;
      const v = B.findByType('graphic')[0];
      const right = B.split(v, 3);
      E.trimEnd(E.capture(v), -0.5);
      E.trimStart(E.capture(right), 1);
      E.startAt(right, editor.engine.runtime.evaluator.end(v));
      E.transition(v, 'cross-fade');
      B.setFloat(right, 'transform/scale/x', 0.5);
      B.setFloat(right, 'transform/scale/y', 0.5);
      editor.engine.editor.addUndoStep();
    });
  });
  await test('exports a timeline with its media and shows what changed', async () => {
    before = await cuts();
    pictures = [await look(1), await look(3.6)];
    await P().locator('[data-id=export]').first().click();
    await P().getByText('Timeline for another editor').click();
    await P().locator('[data-id=go]').last().waitFor();
    await shot('handoff');
    const d = P().waitForEvent('download');
    await P().getByRole('button', { name: 'Export timeline' }).click();
    const file = await d;
    zip = join(out, file.suggestedFilename());
    await file.saveAs(zip);
    assert.match(zip, /\.otioz$/);
    const list = execFileSync('unzip', ['-Z1', zip]).toString().trim().split('\n').sort();
    assert.deepEqual(list, ['content.otio', 'media/A001_C001.mov', 'media/Room tone.wav', 'version.txt']);
    assert.ok(
      execFileSync('unzip', ['-p', zip, 'media/A001_C001.mov'], { maxBuffer: 1e8 }).equals(readFileSync(cam)),
      'the original file, untouched',
    );
    await P().locator('.panel, [data-panel]').first().waitFor();
    await shot('handoff-done');
  });
  await test('packs only the parts used, with handles, without touching a pixel', async () => {
    const long = join(out, 'B002_C007.mov');
    const hash = (f) =>
      execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-f', 'framemd5', '-'])
        .toString()
        .split('\n')
        .filter((l) => l && l[0] !== '#')
        .map((l) => l.split(',').pop().trim());
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=640x360:r=24000/1001:d=40',
      '-f',
      'lavfi',
      '-i',
      'sine=f=440:d=40',
      '-ac',
      '2',
      '-timecode',
      '03:00:00:00',
      '-metadata:s:v',
      'reel_name=B002',
      '-c:v',
      'libx264',
      '-bf',
      '3',
      '-pix_fmt',
      'yuv420p',
      '-g',
      '24',
      long,
    ]);
    await open('?empty');
    const d = readFileSync(long).toString('base64');
    await ev(async (d) => {
      const f = new File([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], 'B002_C007.mov', {
        type: 'video/quicktime',
      });
      const def = await editor.utils.store(f);
      B.setFloat(S.get(), 'scene/frameRate', 23.976);
      for (const [start, from, duration] of [
        [0, 10, 2],
        [2, 11, 2],
        [4, 30, 3],
      ]) {
        await editor.commands.run('clip.media', { uri: def.meta.uri, kind: 'video', start, from, duration });
      }
      await editor.edits.interchange.media.check();
      editor.engine.editor.addUndoStep();
    }, d);
    const times = [0.5, 2.5, 6.5];
    const was = [];
    for (const t of times) {
      was.push(await look(t));
    }
    await P().locator('[data-id=export]').first().click();
    await P().getByText('Timeline for another editor').click();
    await P()
      .locator('.panel select, select')
      .nth(1)
      .selectOption('used')
      .catch(() => P().locator('[data-id=media] select').selectOption('used'));
    await P().waitForTimeout(150);
    await shot('handles');
    const down = P().waitForEvent('download');
    await P().getByRole('button', { name: 'Export timeline' }).click();
    const file = await down;
    const short = join(out, 'short.otioz');
    await file.saveAs(short);
    execFileSync('unzip', ['-oq', short, '-d', join(out, 'short')]);
    const probe = (n) =>
      JSON.parse(
        execFileSync('ffprobe', [
          '-v',
          'error',
          '-of',
          'json',
          '-show_streams',
          '-show_format',
          join(out, 'short', 'media', n),
        ]),
      );
    const all = hash(long);
    // Two shots that share footage are one file; the far one is another. One second of handles, back to a full picture.
    for (const [n, first, last] of [
      ['B002_C007_1.mov', 9, 14],
      ['B002_C007_2.mov', 29, 34],
    ]) {
      const p = probe(n);
      const v = p.streams.find((x) => x.codec_type === 'video');
      const got = hash(join(out, 'short', 'media', n));
      const at = all.indexOf(got[0]);
      assert.deepEqual(got, all.slice(at, at + got.length), `${n}: the same pictures, none missing`);
      assert.ok(at / 23.976 <= first + 0.01 && at / 23.976 > first - 1.1, `${n} starts at ${at / 23.976}`);
      near((at + got.length) / 23.976, last, 0.3, `${n} ends`);
      const frames = 3 * 3600 * 24 + at;
      const two = (x) => String(Math.floor(x)).padStart(2, '0');
      assert.equal(
        v.tags.timecode,
        `${two(frames / 86400)}:${two((frames / 1440) % 60)}:${two((frames / 24) % 60)}:${two(frames % 24)}`,
      );
      assert.ok(p.streams.some((x) => x.codec_type === 'audio'));
      assert.match(JSON.stringify(p), /B002/);
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-xerror',
        '-i',
        join(out, 'short', 'media', n),
        '-f',
        'null',
        '-',
      ]);
    }
    await open('?empty');
    await pick(async () => {
      await P().locator('[data-id=project]').click();
      await P().getByText('Import a timeline').click();
    }, [short]);
    await P().waitForFunction(() => editor.edits.interchange.media.list().length === 2, null, {
      timeout: 20000,
    });
    await P().waitForTimeout(500);
    assert.deepEqual(
      (await media()).map((m) => [m[0], m[1], m[2]]),
      [
        ['B002_C007_1.mov', false, 'B002'],
        ['B002_C007_2.mov', false, 'B002'],
      ],
    );
    for (const [i, t] of times.entries()) {
      assert.ok(
        apart(await look(t), was[i]) < 1.5,
        `picture at ${t} differs by ${apart(await look(t), was[i])}`,
      );
    }
  });
  await test('opens the package again: same cut, same pictures', async () => {
    await open('?empty');
    await pick(async () => {
      await P().locator('[data-id=project]').click();
      await P().getByText('Import a timeline').click();
    }, [zip]);
    const replace = P().getByRole('button', { name: 'Replace' });
    if (await replace.isVisible().catch(() => false)) {
      await replace.click();
    }
    await P().waitForFunction(() => editor.edits.interchange.media.list().length === 2, null, {
      timeout: 20000,
    });
    await P().waitForTimeout(500);
    const after = await cuts();
    after[0].forEach((c, i) =>
      c.slice(1).forEach((v, k) => near(v, before[0][i][k + 1], 0.045, `clip ${i}`)),
    );
    assert.equal((await media()).filter((m) => m[1]).length, 0);
    const now = [await look(1), await look(3.6)];
    now.forEach((p, i) =>
      assert.ok(apart(p, pictures[i]) < 2, `picture ${i} differs by ${apart(p, pictures[i])}`),
    );
    await shot('handoff-back');
  });
  for (const format of ['xml', 'edl']) {
    await test(`imports ${format} without media, then reconnects it`, async () => {
      const text = await ev(
        async (format) => (await editor.edits.interchange.write({ format })).files[0].text,
        format,
      );
      const path = join(out, `cut.${format}`);
      writeFileSync(path, text);
      await open('?empty');
      await pick(async () => {
        await P().locator('[data-id=project]').click();
        await P().getByText('Import a timeline').click();
      }, [path]);
      const replace = P().getByRole('button', { name: 'Replace' });
      await replace.waitFor({ timeout: 1500 }).then(
        () => replace.click(),
        () => {},
      );
      if (format === 'edl') {
        await P().getByText('What frame rate is this EDL?').waitFor();
        await shot('edl-rate');
        await P().getByRole('button', { name: '23.976', exact: true }).click();
      }
      await P().getByRole('button', { name: 'Choose files' }).waitFor();
      await P().waitForTimeout(300);
      if (format === 'xml') {
        await shot('offline');
      }
      assert.equal((await media()).filter((m) => m[1]).length, format === 'xml' ? 2 : 2);
      assert.ok((await P().locator('.clip.broken').count()) >= 3);
      const refused = await ev(() =>
        B.export(S.getCurrentPage(), { time: 1 }).then(
          () => '',
          (e) => e.message,
        ),
      );
      assert.match(refused, /offline/);
      await pick(() => P().getByRole('button', { name: 'Choose files' }).click(), [cam, wav]);
      await P().waitForFunction(() => !editor.edits.interchange.media.list().some((e) => e.offline), null, {
        timeout: 20000,
      });
      await P().waitForTimeout(500);
      const after = await cuts();
      after[0].forEach((c, i) =>
        c.slice(1).forEach((v, k) => near(v, before[0][i][k + 1], 0.05, `clip ${i}`)),
      );
      const now = [await look(1), await look(3.6)];
      assert.ok(apart(now[0], pictures[0]) < 4, `shot one differs by ${apart(now[0], pictures[0])}`);
      if (format === 'xml') {
        assert.ok(apart(now[1], pictures[1]) < 4, `shot two differs by ${apart(now[1], pictures[1])}`);
      }
      assert.equal(await P().locator('.clip.broken').count(), 0);
      if (format === 'edl') {
        await open('?empty');
      }
    });
  }
}
