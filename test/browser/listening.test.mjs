/** Captions that follow the sound, Whisper's side of it, and cloud services. Run through editor.test.mjs. */
import assert from 'node:assert/strict';
export async function listening({ test, open, ev, shot, page }) {
  const P = () => page();
  const $ = (s) => P().locator(s);
  const wait = (ms) => P().waitForTimeout(ms);
  const quiet = () =>
    P().waitForFunction(
      () => !editor.listening.state.now && !Object.keys(editor.listening.state.files).length,
      null,
      { timeout: 30000 },
    );
  /** Two recordings of six seconds, and a thread that hears a word every half second and takes notes. */
  const ready = async (query = '', whisper = true) => {
    await open(`?empty&bare&ui=default${query}`);
    await ev(async (whisper) => {
      localStorage.removeItem('nle.whisper');
      localStorage.removeItem('nle.transcriber');
      window.heard = [];
      const talk = (s, hz) => {
        const n = s * 16000;
        const x = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          x[i] = Math.sin((i * hz * 6.283) / 16000) * 0.4 * (i % 8000 < 7000 ? 1 : 0.02);
        }
        return sdk.wavOf([x], 16000);
      };
      window.files = [];
      for (const [i, hz] of [
        [0, 220],
        [1, 330],
      ]) {
        const a = await editor.utils.store(new File([talk(6, hz)], `talk${i}.wav`, { type: 'audio/wav' }));
        files.push(editor.engine.editor.getAbsoluteURI(a.meta.uri));
        await editor.commands.run('clip.media', { uri: a.meta.uri, kind: 'audio', start: i * 7 });
      }
      window.said = [
        'one two three. four five six seven eight nine ten eleven twelve',
        'red green blue. grey white black pink brown gold teal plum rust',
      ];
      let n = 0;
      const thread = () => {
        const w = {
          terminate() {
            w.over = true;
          },
          postMessage: async (m) => {
            await new Promise((r) => setTimeout(r, 120));
            if (m.load) {
              w.onmessage({ data: { loaded: 5e6, total: 1e7 } });
              await new Promise((r) => setTimeout(r, 60));
              w.onmessage({ data: { id: m.id } });
              heard.push('load');
              return;
            }
            heard.push(+(m.audio.length / 16000).toFixed(1));
            const words = said[n++ % 2]
              .split(' ')
              .map((text, i) => ({ text, start: i / 2, end: i / 2 + 0.42 }));
            w.onmessage({ data: { id: m.id, done: { words, language: 'en' } } });
          },
        };
        return w;
      };
      window.offer = (o = {}) =>
        editor.providers.register(
          sdk.browserWhisper({ here: { device: 'wasm', model: 'base' }, worker: thread, ...o }),
        );
      if (whisper) {
        offer({ agreed: true });
      }
    }, whisper);
    await wait(500);
  };
  const lines = () =>
    ev(() => {
      const t = E.spoken.track();
      return t === null ? [] : E.captions.cues(t).map((c) => c.text);
    });

  await test('listening: captions of the sound above the tracks, corrected, styled, hidden and saved', async () => {
    await ready();
    assert.ok(await $('.row.captions.off').isVisible());
    await $('[data-id="caption-show"]').click();
    await $('.deaf').first().waitFor();
    await shot('listening');
    await P().waitForFunction(() => E.spoken.files().length === 2);
    await wait(300);
    assert.deepEqual((await lines()).slice(0, 2), [
      'one two three.',
      'four five six seven eight nine ten eleven',
    ]);
    assert.equal(await ev(() => heard.filter((x) => x === 'load').length), 1);
    assert.equal(await $('.deaf').count(), 0);
    // Moved, and the words go along, in one step.
    const steps = await ev(() => engine.store.steps);
    await ev(() => {
      const a = B.findAll().filter((x) => B.getType(x).endsWith('/audio'))[1];
      E.startAt(a, 20);
      engine.editor.addUndoStep();
    });
    assert.equal(
      await ev(() => E.captions.cues(E.spoken.track()).find((c) => c.text.startsWith('red')).start),
      20,
    );
    assert.equal(await ev(() => engine.store.steps), steps + 1);
    await $('.clip.said').first().dblclick();
    await $('.clip.said textarea').fill('One, two, three.');
    await P().keyboard.press('Enter');
    await wait(200);
    assert.equal((await lines())[0], 'One, two, three.');
    assert.deepEqual(await ev(() => E.spoken.fixes(files[0])), { 0: 'One,', 1: 'two,' });
    await P().keyboard.press('Control+z');
    await wait(300);
    assert.equal((await lines())[0], 'one two three.');
    await $('[data-id="caption-styles"]').click();
    await $('[data-style="karaoke"]').click();
    await $('[data-id="motion"]').selectOption('words');
    await wait(300);
    await ev(() => B.setPlaybackTime(E.page(), 0.7));
    await wait(400);
    await shot('listening-panel');
    assert.equal(
      await ev(() =>
        B.getType(B.getInAnimation(E.captions.list(E.spoken.track())[0]))
          .split('/')
          .pop(),
      ),
      'letters_text',
    );
    const [saved] = await Promise.all([P().waitForEvent('download'), $('[data-id="srt"]').click()]);
    assert.match(saved.suggestedFilename(), /\.srt$/);
    assert.equal(await $('.when input').first().getAttribute('readonly'), '');
    await $('.clip.said').first().click({ button: 'right' });
    const menu = await $('.menu.context').innerText();
    assert.match(menu, /Correct the words/);
    assert.match(menu, /Take these words out/);
    assert.doesNotMatch(menu, /Duplicate|Speed/);
    await P().keyboard.press('Escape');
    await $('[data-id="caption-show"]').click();
    await wait(200);
    assert.equal(await $('.clip.said').count(), 0);
    assert.equal(await ev(() => E.spoken.shown()), false);
    await $('[data-id="caption-show"]').click();
    await wait(200);
    assert.ok((await $('.clip.said').count()) > 3);
    assert.equal(await ev(() => E.captions.styleOf(E.spoken.track())), 'karaoke');
  });
  await test('listening: words come in as they are spoken', async () => {
    const alpha = (time) =>
      ev(async (time) => {
        const t = E.spoken.track();
        const c = E.captions.list(t)[0];
        B.setPlaybackTime(E.page(), B.getTimeOffset(c) + time);
        await new Promise((r) => setTimeout(r, 350));
        const f = await B.export(E.page(), { mimeType: 'image/png', targetWidth: 960, targetHeight: 540 });
        const i = await createImageBitmap(f);
        const x = new OffscreenCanvas(i.width, i.height).getContext('2d');
        x.drawImage(i, 0, 0);
        const d = x.getImageData(0, 0, i.width, i.height).data;
        let n = 0;
        for (let k = 0; k < d.length; k += 4) {
          if (d[k] + d[k + 1] > 300) {
            n++;
          }
        }
        return n;
      }, time);
    const a = await alpha(0.4);
    const b = await alpha(0.9);
    const c = await alpha(1.42);
    assert.ok(a > 50 && b > a * 1.4 && c > b * 1.2, `${a} ${b} ${c}`);
  });
  await test('listening: long files in stretches, none of it while playing, and stopped when asked', async () => {
    await ready();
    await ev(async () => {
      const x = new Float32Array(16000 * 300);
      for (let i = 0; i < x.length; i++) {
        x[i] = Math.sin(i * 0.08) * 0.4 * (i % 80000 < 76000 ? 1 : 0.001);
      }
      const a = await editor.utils.store(
        new File([sdk.wavOf([x], 16000)], 'long.wav', { type: 'audio/wav' }),
      );
      window.long = a.meta.uri;
      await editor.commands.run('clip.media', { uri: a.meta.uri, kind: 'audio', start: 30 });
      B.setPlaying(E.page(), true);
      void editor.listening.hear([long]).catch(() => {});
    });
    await wait(1500);
    assert.deepEqual(await ev(() => heard), [], 'not while playing');
    await ev(() => B.setPlaying(E.page(), false));
    await P().waitForFunction(() => E.spoken.has(long), null, { timeout: 40000 });
    const parts = await ev(() => heard.filter((x) => x !== 'load'));
    assert.ok(parts.length >= 10 && parts.every((s) => s <= 28.6), JSON.stringify(parts));
    const last = await ev(() => E.spoken.words(long).at(-1).start);
    assert.ok(last > 270 && last < 300, String(last));
    await ev(async () => {
      E.spoken.put(long, null);
      void editor.listening.hear([long]).catch(() => {});
      await new Promise((r) => setTimeout(r, 900));
      editor.listening.stop();
    });
    await P().waitForFunction(() => !editor.listening.state.now);
    await wait(400);
    assert.equal(await ev(() => E.spoken.has(long)), false);
    assert.equal(await ev(() => editor.listening.state.now), null);
  });
  await test('listening: in the background when asked to, and never a download or a bill nobody agreed to', async () => {
    await ready('', false);
    await ev(() => {
      window.other = new sdk.Listening(editor, true);
      editor.providers.register('speech-to-text', {
        id: 'paid',
        label: 'Paid',
        metered: true,
        run: async () => {
          heard.push('paid');
          return { data: { words: [{ text: 'x', start: 0, end: 1 }] } };
        },
      });
      other.look();
    });
    await wait(2200);
    assert.deepEqual(await ev(() => heard), []);
    await ev(() => {
      window.soft = new sdk.Listening(editor, 'downloaded');
      offer();
      soft.look();
    });
    await wait(2200);
    assert.deepEqual(await ev(() => heard), []);
    assert.equal(await $('.dialog').count(), 0);
    await ev(() => {
      localStorage.setItem(
        'nle.whisper',
        JSON.stringify(['https://huggingface.co/onnx-community/whisper-base_timestamped#wasm']),
      );
      soft.look();
    });
    await P().waitForFunction(() => E.spoken.files().length === 2, null, { timeout: 20000 });
    assert.equal(await ev(() => heard.includes('paid')), false);
    await ev(() => localStorage.removeItem('nle.whisper'));
  });
  await test('listening: asks before the first download', async () => {
    await ready('', false);
    await ev(() => offer());
    await wait(400);
    await $('[data-id="caption-show"]').click();
    await $('.dialog', { hasText: 'Download 77 MB?' }).waitFor();
    await $('.dialog').getByText('Not now').click();
    await wait(300);
    assert.deepEqual(await ev(() => heard), []);
  });
  await test('cloud: one key connects every kind of model, and choices stay', async () => {
    const OR = 'https://openrouter.ai/api/v1';
    const keys = [];
    const serve = async () => {
      await P().route(`${OR}/**`, async (r) => {
        const u = r.request().url();
        const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
        if (r.request().method() === 'OPTIONS') {
          return r.fulfill({ status: 204, headers: h });
        }
        const open = /\/(images|videos)\/models$/.test(u) && !r.request().headers().authorization;
        if (!open) {
          keys.push(r.request().headers().authorization);
        }
        const j = (d, status = 200) => r.fulfill({ status, headers: h, json: d });
        if (open) {
          return j({
            data: [
              {
                id: 'x/image-2',
                supported_parameters: { input_references: { type: 'range', min: 0, max: 5 } },
              },
            ],
          });
        }
        if (!/good/.test(r.request().headers().authorization)) {
          return j({ error: { message: 'no' } }, 401);
        }
        if (u.endsWith('/key')) {
          return j({ data: {} });
        }
        if (u.includes('/videos/models')) {
          return j({
            data: [
              {
                id: 'v/film',
                name: 'Film One',
                supported_durations: [4, 8],
                supported_frame_images: ['first_frame'],
              },
            ],
          });
        }
        const kind = new URL(u).searchParams.get('output_modalities');
        return j({
          data: [
            {
              id: `x/${kind}-1`,
              name: `First ${kind}`,
              supported_parameters: ['tools'],
              architecture: { input_modalities: ['image'] },
            },
            {
              id: `x/${kind}-2`,
              name: `Second ${kind}`,
              supported_parameters: ['tools'],
              architecture: { input_modalities: ['image'] },
            },
          ],
        });
      });
    };
    await open('?empty&bare&people&ui=default');
    await serve();
    await ev(() => {
      localStorage.removeItem('nle.connections');
      const real = window.fetch;
      window.fetch = (u, i) =>
        /sk-bad/.test(i?.headers?.authorization)
          ? Promise.resolve(new Response('{}', { status: 401 }))
          : real(u, i);
    });
    assert.equal(await $('.nav [data-id="assistant"]').count(), 1);
    await $('.dock [data-id="generate"]').click();
    await $('.connect-card').waitFor();
    await wait(300);
    await shot('cloud-invite');
    await $('[data-connect="openrouter"]').click();
    await $('[data-id="cloud-key"]').waitFor();
    await $('.connections header button').last().click();
    await $('.nav').getByText('Project', { exact: true }).click();
    await P().getByText('AI models…').click();
    await shot('cloud');
    await $('[data-service="openrouter"]').click();
    await $('[data-id="cloud-key"]').fill('sk-bad');
    await $('[data-id="cloud-connect"]').click();
    await $('.connections .wrong').waitFor();
    assert.match(await $('.connections .wrong').innerText(), /refused/);
    await $('[data-id="cloud-key"]').fill('sk-good');
    await $('[data-id="cloud-connect"]').click();
    await $('[data-purpose="image"]').waitFor();
    await wait(300);
    await shot('cloud-models');
    assert.match(await $('[data-purpose="image"] > .button').innerText(), /First image/);
    await $('[data-purpose="image"] > .button').click();
    await $('.find-model input').fill('second');
    await $('[data-model="x/image-2"]').click();
    await $('[data-purpose="video"] > .button').click();
    await $('[data-model=""]').click();
    await $('[data-id="cloud-done"]').click();
    await wait(300);
    const types = () =>
      ev(() =>
        Object.fromEntries(
          editor.providers.types().map((t) => [t.id, editor.providers.list(t.id).map((p) => p.id)]),
        ),
      );
    assert.deepEqual((await types())['text-to-image'], ['openrouter:x/image-2']);
    assert.equal((await types())['text-to-video'], undefined);
    assert.equal(await $('.dock [data-id="generate"]').count(), 1);
    assert.equal(await $('.nav [data-id="assistant"]').count(), 1);
    await P().reload();
    await serve();
    await P().waitForFunction('window.editor?.engine');
    await wait(600);
    assert.deepEqual((await types())['text-to-image'], ['openrouter:x/image-2']);
    await ev(() => editor.connections.disconnect('openrouter'));
    assert.deepEqual(await types(), {});
    assert.equal(await ev(() => localStorage.getItem('nle.connections')), '[]');
    assert.ok(keys.every((k) => /sk-(good|bad)/.test(k)));
  });
  void quiet;
}
