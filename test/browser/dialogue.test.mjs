/** Voices, new lines and changed words, from the timeline. Run through editor.test.mjs. */
import assert from 'node:assert/strict';
export async function dialogue({ test, open, ev, shot, page }) {
  const P = () => page();
  const $ = (s) => P().locator(s);
  const wait = (ms) => P().waitForTimeout(ms);
  /** A film with sound on the timeline, and speech models that note what they were asked. */
  const ready = async () => {
    await open('?empty&bare');
    await ev(() => {
      indexedDB.deleteDatabase('nle-voices');
      window.asked = [];
      const wav = (s, hz) => {
        const n = s * 24000;
        const v = new DataView(new ArrayBuffer(44 + n * 2));
        const t = (a, x) => [...x].forEach((c, i) => v.setUint8(a + i, c.charCodeAt(0)));
        t(0, 'RIFF');
        v.setUint32(4, 36 + n * 2, true);
        t(8, 'WAVEfmt ');
        v.setUint32(16, 16, true);
        v.setUint16(20, 1, true);
        v.setUint16(22, 1, true);
        v.setUint32(24, 24000, true);
        v.setUint32(28, 48000, true);
        v.setUint16(32, 2, true);
        v.setUint16(34, 16, true);
        t(36, 'data');
        v.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) {
          v.setInt16(44 + i * 2, Math.sin((i / 24000) * hz * 6.283) * 2000, true);
        }
        return new Blob([v.buffer], { type: 'audio/wav' });
      };
      window.wav = wav;
      const heard = async (m) => {
        const b = m.blob ?? (await (await fetch(m.uri)).blob());
        return b.size;
      };
      editor.providers.register('text-to-speech', {
        id: 'fake',
        label: 'Fake voice',
        clones: true,
        voices: [{ id: 'nova', name: 'Nova' }],
        run: async (i) => {
          asked.push({
            ...i,
            sample: i.sample && {
              start: i.sample.start,
              end: i.sample.end,
              name: i.sample.name,
              bytes: await heard(i.sample),
            },
          });
          return { outputs: [{ blob: wav(i.text.length > 30 ? 4 : 1.5, 200), mimeType: 'audio/wav' }] };
        },
      });
      editor.providers.register('speech-edit', {
        id: 'fake',
        label: 'Fake voice',
        limits: { maxDuration: 30 },
        run: async (i) => {
          asked.push({ original: i.original, text: i.text, from: i.audio.start, to: i.audio.end });
          return { outputs: [{ blob: wav(3.4, 300), mimeType: 'audio/wav' }] };
        },
      });
    });
    await ev(async () => {
      const a = await editor.utils.store(
        new File([await (await fetch('surf.mp4')).blob()], 'surf.mp4', { type: 'video/mp4' }),
      );
      await editor.commands.run('clip.media', { uri: a.meta.uri, kind: 'video', start: 1 });
      const sound = E.cuts
        .tracks()
        .flatMap((t) => E.cuts.clips(t))
        .find((c) => B.getType(c).endsWith('/audio'));
      window.line = sound;
      B.select(sound);
      engine.editor.addUndoStep();
    });
    await wait(400);
  };
  const menu = async (label) => {
    await $(`.clip[data-id="${await ev(() => line)}"]`)
      .first()
      .click({ button: 'right' })
      .catch(async () => {
        const box = await ev(() => {
          const r = editor.root.shadowRoot
            .querySelector(`[data-clip="${line}"], [data-id="${line}"]`)
            ?.getBoundingClientRect();
          return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await P().mouse.click(box.x, box.y, { button: 'right' });
      });
    await $('.menu.context button').filter({ hasText: label }).click();
    await wait(300);
  };
  const clips = () =>
    ev(() =>
      E.cuts.tracks().flatMap((t) =>
        E.cuts.clips(t).map((c) => ({
          id: c,
          name: B.getName(c),
          track: B.getName(t),
          kind: B.getType(c).split('/').pop(),
          start: engine.runtime.evaluator.start(c),
          length: B.getDuration(c),
          muted: E.mediaOf(c) !== null && B.isMuted(E.mediaOf(c)),
        })),
      ),
    );

  await test('dialogue: a new line in the voice of a clip, at the playhead, as loud as the original', async () => {
    await ready();
    await ev(() => B.setPlaybackTime(E.page(), 0.5));
    await menu('New line in this voice');
    await shot('dialogue-say');
    assert.ok(await $('.speak [data-id="go"]').isDisabled(), 'nothing to say yet');
    await $('.speak [data-id="text"]').fill('We leave at dawn.');
    assert.ok(await $('.speak [data-id="go"]').isDisabled(), 'the speaker has to agree');
    await $('.speak [data-id="consent"]').check();
    await $('.speak [data-id="go"]').click();
    await P().waitForFunction(() => asked.length === 1 && !editor.generator.active.size);
    await wait(500);
    const [a] = await ev(() => asked);
    const ref = await ev(() => editor.generator.mediaOf(line));
    assert.equal(a.text, 'We leave at dawn.');
    assert.equal(a.voice, undefined);
    assert.ok(Math.abs(a.sample.end - ref.end) < 0.01 && a.sample.bytes > 1000, JSON.stringify(a));
    const made = (await clips()).find((c) => c.name.startsWith('We leave'));
    assert.ok(
      Math.abs(made.start - 0.5) < 0.05 && Math.abs(made.length - 1.5) < 0.05 && made.track === 'ADR',
      JSON.stringify(made),
    );
    await P().waitForFunction((id) => B.getFloat(E.mediaOf(id), 'sound/gain') !== 0, made.id, {
      timeout: 10000,
    }); // brought to the level of the original
    // Said once per project, and put beside the last one.
    await ev(() => {
      B.select(line);
      B.setPlaybackTime(E.page(), 3);
    });
    await menu('New line in this voice');
    assert.equal(await $('.speak [data-id="consent"]').count(), 0);
    await $('.speak [data-id="text"]').fill('Or not.');
    await P().keyboard.press('Control+Enter');
    await P().waitForFunction(() => asked.length === 2 && !editor.generator.active.size);
    await wait(400);
    assert.equal((await clips()).filter((c) => c.track === 'ADR').length, 2);
  });
  await test('dialogue: over the old line, which goes quiet, and again later with other words', async () => {
    await ev(() => B.select(line));
    await menu('New line in this voice');
    await $('.speak [data-id="text"]').fill('Over it.');
    await $('.speak [data-where="over"]').click();
    await $('.speak [data-id="go"]').click();
    await P().waitForFunction(() => asked.length === 3 && !editor.generator.active.size);
    await P().waitForFunction(() => B.isMuted(E.mediaOf(line)), null, { timeout: 5000 });
    const all = await clips();
    const old = all.find((c) => c.name.startsWith('Over'));
    assert.ok(Math.abs(old.start - 1) < 0.05);
    await ev(async (id) => {
      await (
        await editor.generator.again(id, { text: 'Said differently' })
      ).done;
    }, old.id);
    const last = await ev(() => asked.at(-1));
    assert.equal(last.text, 'Said differently');
    assert.ok(last.sample.bytes > 1000, 'the voice is found again');
  });
  await test('dialogue: changes words in a recording and keeps the rest of the timeline', async () => {
    await ready();
    await ev(() => {
      E.captions.add([{ text: 'The boat leaves tomorrow', start: 1.2, end: 3 }]);
      B.select(line);
    });
    const before = await ev(() => ({
      uri: B.getString(line, 'audio/fileURI'),
      start: engine.runtime.evaluator.start(line),
    }));
    await menu('Change the words');
    assert.equal(
      await $('.speak [data-id="original"]').inputValue(),
      'The boat leaves tomorrow',
      'known from the captions',
    );
    assert.ok(await $('.speak [data-id="go"]').isDisabled());
    await $('.speak [data-id="changed"]').fill('The boat leaves tonight');
    assert.equal(await $('.diff ins').innerText(), 'tonight');
    assert.equal(await $('.diff del').innerText(), 'tomorrow');
    await $('.speak [data-id="consent"]').check();
    await shot('dialogue-edit');
    await $('.speak [data-id="go"]').click();
    await P().waitForFunction(() => asked.length === 1 && !editor.generator.active.size);
    await wait(400);
    const a = await ev(() => asked[0]);
    const after = await ev(() => ({
      uri: B.getString(line, 'audio/fileURI'),
      start: engine.runtime.evaluator.start(line),
      length: B.getDuration(line),
    }));
    assert.deepEqual([a.original, a.text], ['The boat leaves tomorrow', 'The boat leaves tonight']);
    assert.notEqual(after.uri, before.uri);
    assert.equal(after.start, before.start);
    assert.ok(Math.abs(after.length - 3.4) < 0.05, `the whole new recording, ${after.length}`);
    await ev(() => engine.editor.undo());
    assert.equal(await ev(() => B.getString(line, 'audio/fileURI')), before.uri, 'one undo brings it back');
  });
  await test('dialogue: a long recording is copied from the part someone marked', async () => {
    await ready();
    const got = await ev(async () => {
      const D = editor.dialogue;
      const m = editor.edits.mediaOf(line);
      B.setDouble(line, 'audio/totalDuration', 600);
      B.setTrimLength(line, 300);
      B.setDuration(line, 300);
      B.setPlaybackTime(E.page(), 101);
      const at = D.part(line);
      B.setMetadata(E.page(), 'nle/range', JSON.stringify({ start: 21, end: 29 }));
      const marked = D.part(line);
      return [at.of, at.ref.start, at.ref.end, marked.of, marked.ref.start, marked.ref.end].map((x) =>
        typeof x === 'number' ? Math.round(x * 100) / 100 : x,
      );
    });
    assert.deepEqual(got, ['playhead', 94, 106, 'range', 20, 28]);
  });
  await test('voices: a library to hear and choose from, and voices of your own that stay', async () => {
    await ready();
    await ev(() => editor.commands.run('voice.manage'));
    await wait(400);
    assert.equal(await $('.voice').count(), 28, 'one of the model, 27 from the library');
    await $('[data-voice="imogen"] .regular').click();
    await P().waitForFunction(
      () => editor.voices.state.playing === 'imogen' && editor.voices.audio?.currentTime > 0.05,
      null,
      { timeout: 8000 },
    );
    await shot('voices');
    await $('[data-voice="imogen"] .regular').click();
    assert.equal(await ev(() => editor.voices.state.playing), null);
    await $('[data-id="voice-filter"]').selectOption('de');
    assert.equal(await $('.voice').count(), 2);
    await $('[data-id="voice-filter"]').selectOption('');
    await $('[data-id="voice-add"]').click();
    await $('[data-id="voice-name"]').fill('Surfer');
    assert.ok(await $('[data-id="voice-save"]').isDisabled(), 'not without a yes');
    await $('[data-id="voice-consent"]').check();
    await shot('voice-new');
    await $('[data-id="voice-save"]').click();
    await wait(1200);
    assert.match(await $('.voice').first().innerText(), /Surfer/);
    await $('.voice').first().hover();
    await $('[data-id="voice-rename"]').click();
    await P().keyboard.type('Diver');
    await P().keyboard.press('Enter');
    await wait(400);
    await P().keyboard.press('Escape');
    await P().reload();
    await P().waitForFunction('window.editor?.engine');
    await ev(() => editor.voices.load());
    assert.deepEqual(await ev(() => editor.voices.state.mine.map((v) => v.name)), ['Diver']);
    // Its recording goes to a model that has never heard of it, and its name does not.
    const got = await ev(async () => {
      let got;
      editor.providers.register('text-to-speech', {
        id: 'x',
        clones: true,
        run: async (i) => {
          got = [i.voice, i.sample.name, i.sample.blob.size > 1000];
          return { text: '' };
        },
      });
      await editor.providers.run(
        'text-to-speech',
        { text: 'a', voice: editor.voices.state.mine[0].id },
        { provider: 'x' },
      ).done;
      return got;
    });
    assert.deepEqual(got, [undefined, 'Diver', true]);
    await ev(() => editor.voices.remove(editor.voices.state.mine[0].id));
    assert.equal(
      await ev(
        async () =>
          await new Promise((ok) => {
            const r = indexedDB.open('nle-voices');
            r.onsuccess = () => {
              const q = r.result.transaction('voices').objectStore('voices').count();
              q.onsuccess = () => ok(q.result);
            };
          }),
      ),
      0,
    );
  });
  await test('voices: chosen in the Generate panel, and captions read at their own times', async () => {
    await ready();
    await ev(() => {
      E.captions.add([
        { text: 'One.', start: 0.5, end: 1.5 },
        { text: 'Two.', start: 3, end: 4 },
      ]);
      editor.ui.setGlobalStateValue('nle.generate.type', 'text-to-speech');
      editor.ui.setGlobalStateValue('nle.generate.provider.text-to-speech', 'fake');
      editor.ui.openPanel('nle.panel.generate', { position: 'left' });
    });
    await wait(500);
    await $('[data-panel] button, .panel button').filter({ hasText: 'Choose a voice' }).click();
    await $('[data-pick="nova"]').click();
    await wait(300);
    assert.ok(await $('.panel button').filter({ hasText: /nova/i }).count());
    await ev(() => editor.commands.run('captions.read', { voice: 'nova', provider: 'fake' }));
    await wait(400);
    const l = (await clips()).filter((c) => c.track === 'Narration').sort((a, b) => a.start - b.start);
    assert.deepEqual(
      l.map((c) => [c.name, Math.round(c.start * 10) / 10]),
      [
        ['One.', 0.5],
        ['Two.', 3],
      ],
    );
    assert.deepEqual(await ev(() => asked.map((a) => a.voice)), ['nova', 'nova']);
  });
  await test('voices: nothing is copied or downloaded until someone says so', async () => {
    await ready();
    const said = await ev(async () => {
      const out = [];
      for (const f of [
        () => editor.commands.run('dialogue.say', { text: 'x', clips: [line], provider: 'fake' }),
        () =>
          editor.providers.run(
            'text-to-speech',
            { text: 'x', sample: { uri: 'data:audio/wav;base64,' } },
            { provider: 'fake' },
          ).done,
        () =>
          editor.providers.run(
            'speech-edit',
            { audio: { uri: 'data:audio/wav;base64,' }, original: 'a', text: 'b' },
            { provider: 'fake' },
          ).done,
      ]) {
        out.push(
          await f().then(
            () => 'done',
            (e) => e.code ?? e.cause?.code ?? e.message,
          ),
        );
      }
      return [out, asked.length];
    });
    assert.equal(said[1], 0);
    assert.ok(
      said[0].every((x) => x === 'consent' || /agreed/.test(x)),
      JSON.stringify(said),
    );
    await ev(() => {
      window.runs = 0;
      editor.providers.register('text-to-speech', {
        id: 'big',
        voices: [{ id: 'a', name: 'A' }],
        setup: async () => (runs ? null : { bytes: 1e9, about: 'Kept for next time.' }),
        run: async () => {
          runs++;
          return { outputs: [{ blob: wav(1, 200) }] };
        },
      });
      window.first = editor.providers.run('text-to-speech', { text: 'x' }, { provider: 'big' }).done.then(
        () => 'done',
        (e) => e.message,
      );
    });
    await $('.dialog').filter({ hasText: 'Download 1.0 GB?' }).waitFor();
    await shot('voice-download');
    await $('.dialog button').filter({ hasText: 'Not now' }).click();
    assert.match(await ev(() => first), /downloaded first/);
    assert.equal(await ev(() => runs), 0);
  });
  await test('dialogue: a model that can’t copy speaks in a voice of its own', async () => {
    await ready();
    await ev(() => {
      editor.providers.list('text-to-speech')[0].clones = false;
      editor.providers.register('text-to-speech', {
        id: 'fake',
        label: 'Fake voice',
        voices: [
          { id: 'nova', name: 'Nova' },
          { id: 'onyx', name: 'Onyx' },
        ],
        run: async (i) => {
          asked.push(i);
          return { outputs: [{ blob: wav(1, 200) }] };
        },
      });
    });
    await menu('New line…');
    await wait(200);
    assert.match(await $('.whose b').innerText(), /Nova/);
    assert.equal(await $('.speak [data-id="consent"]').count(), 0);
    assert.equal(await $('.speak [data-id="save-voice"]').count(), 0);
    await $('[data-id="other"]').click();
    assert.equal(await $('[data-id="voice-add"]').count(), 0);
    await $('[data-pick="onyx"]').click();
    await $('.speak [data-id="text"]').fill('Hello');
    await $('.speak [data-id="go"]').click();
    await P().waitForFunction(() => asked.length === 1);
    assert.equal(await ev(() => asked[0].voice), 'onyx');
  });
  await test('models: nothing that needs one shows until it is connected, anywhere', async () => {
    const seen = () =>
      ev(async () => {
        const r = editor.root.shadowRoot;
        const pal = await new Promise((ok) => {
          editor.ui.setGlobalStateValue('nle.palette', true);
          setTimeout(() => {
            const l = [...r.querySelectorAll('[role="option"], .palette button')].map((x) =>
              x.textContent.trim(),
            );
            editor.ui.setGlobalStateValue('nle.palette', false);
            ok(l);
          }, 400);
        });
        return {
          bar: !!r.querySelector('.nav [data-id="assistant"]'),
          dock: [...r.querySelectorAll('.dock button')].some((b) => /Generate/.test(b.textContent)),
          features: ['assistant', 'generate', 'dialogue'].filter((f) => editor.ui.hasFeature(f)),
          palette: pal.filter((t) => /generate|voices|new line|change the words|assistant|speech/i.test(t)),
        };
      });
    await open('?empty&bare');
    assert.deepEqual(await seen(), { bar: false, dock: false, features: [], palette: [] });
    await ev(async () => {
      const a = await editor.utils.store(
        new File([await (await fetch('surf.mp4')).blob()], 'surf.mp4', { type: 'video/mp4' }),
      );
      await editor.commands.run('clip.media', { uri: a.meta.uri, kind: 'video', start: 0 });
    });
    await wait(500);
    const context = async () => {
      await $('.clip').first().click({ button: 'right' });
      await wait(200);
      const t = await $('.menu.context').innerText();
      await P().keyboard.press('Escape');
      return t;
    };
    assert.doesNotMatch(await context(), /line|words|model/i);
    await ev(() =>
      editor.providers.register('text-to-speech', {
        id: 'only',
        voices: [{ id: 'a', name: 'A' }],
        run: async () => ({ text: '' }),
      }),
    );
    await wait(300);
    const menu = await context();
    assert.match(menu, /New line/);
    assert.doesNotMatch(menu, /Change the words/);
    const now = await seen();
    assert.deepEqual([now.bar, now.dock, now.features], [false, true, ['generate', 'dialogue']]);
    assert.ok(!now.palette.some((t) => /change the words/i.test(t)));
    await $('.dock').getByText('Generate', { exact: true }).click();
    await wait(300);
    assert.equal(await $('[data-id="type"] select').count(), 0, 'nothing to choose between');
    assert.match(await $('.panel.left').innerText(), /Text to speech/);
    await ev(() => editor.providers.register('llm', testing.scriptedModel([])));
    await wait(300);
    assert.equal((await seen()).bar, true);
  });
  /** The real provider with an engine that only takes notes, and a small model on the network. */
  const pretend = async (preload, query = '') => {
    await open(`?empty&bare${query}`);
    return ev(async (preload) => {
      await caches.delete('zonos3-web-models-v6');
      localStorage.removeItem('nle.speech');
      window.calls = [];
      window.net = [];
      const real = window.fetch;
      window.fetch = async (u, i) => {
        const m = /\/tiny\/(\w+)\/(.+)$/.exec(String(u));
        if (!m) {
          return real(u, i);
        }
        if (m[2] === 'manifest.json') {
          return Response.json({
            shards: ['0.bin', '1.bin'],
            tensors: { a: { shard: 0, nbytes: 1000 }, b: { shard: 1, nbytes: 500 } },
          });
        }
        net.push(`${m[1]}/${m[2]}`);
        await new Promise((r) => setTimeout(r, 40));
        return new Response(new Uint8Array(1500));
      };
      window.hold = null;
      const engine = {
        init: async () => {
          calls.push('init');
        },
        onFatal() {},
        onEncoderProgress() {},
      };
      const localFetch = async (u, i) => {
        const b = i?.body ? JSON.parse(i.body) : {};
        if (u === '/v2/speakers') {
          return Response.json({ speakers: [] });
        }
        calls.push(u === '/v2/edit' ? 'edit' : b.speaker_audio_base64 ? 'copy' : 'speak');
        if (hold) {
          await hold;
        }
        const w = new Uint8Array(
          await (
            await fetch(
              'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQIAAAAAAA==',
            )
          ).arrayBuffer(),
        );
        return u === '/v2/edit'
          ? Response.json({ takes: [{ audio_base64: btoa(String.fromCharCode(...w)) }] })
          : new Response(w, { headers: { 'content-type': 'audio/wav' } });
      };
      window.offer = (preload) =>
        editor.providers.register(
          sdk.browserSpeech({
            models: `${location.origin}/tiny/`,
            preload,
            engine: async () => ({ engine, localFetch }),
          }),
        );
      offer(preload);
    }, preload);
  };
  await test('speech gets ready ahead of time: downloaded, loaded and run once, without asking', async () => {
    await pretend(true);
    await ev(async () => {
      await editor.providers.warm('text-to-speech');
    });
    assert.deepEqual(await ev(() => [...new Set(net.map((x) => x.split('/')[0]))].sort()), [
      'backbone',
      'spk',
      'zac',
    ]);
    assert.deepEqual(await ev(() => calls), ['init', 'speak', 'speak', 'copy']);
    await ev(async () => {
      await editor.providers.warm('speech-edit');
    });
    assert.equal(await ev(() => calls.at(-1)), 'edit');
    assert.equal(await ev(() => net.length), 14, 'each file once');
    assert.equal(
      await ev(() => editor.providers.list('speech-edit')[0].setup()),
      null,
      'nobody is asked any more',
    );
    await ev(async () => {
      const n = calls.length;
      await editor.providers.run('text-to-speech', { text: 'Hi', voice: 'imogen' }).done;
      window.extra = calls.length - n;
    });
    assert.equal(await ev(() => extra), 1);
    assert.equal(await $('.dialog').count(), 0);
  });
  await test('speech gets ready ahead of time: a line asked for meanwhile waits, and only the parts wanted are fetched', async () => {
    await pretend(['speaking']);
    const r = await ev(async () => {
      const w = editor.providers.warm('text-to-speech');
      await new Promise((r) => setTimeout(r, 60));
      const job = editor.providers.run('text-to-speech', { text: 'Hi', voice: 'imogen' });
      const busy = editor.providers.warmth('text-to-speech', 'zonos3-mini');
      await job.done;
      await w;
      await editor.providers.warm('speech-edit');
      return {
        busy: !!busy,
        twice: net.length - new Set(net).size,
        parts: [...new Set(net.map((x) => x.split('/')[0]))].sort(),
        after: editor.providers.warmth('text-to-speech', 'zonos3-mini'),
      };
    });
    assert.deepEqual(r, { busy: true, twice: 0, parts: ['backbone', 'zac'], after: null });
  });
  await test('speech gets ready ahead of time: from what is here already, and never a download', async () => {
    await pretend('downloaded');
    await ev(async () => {
      await editor.providers.warm('text-to-speech');
      await editor.providers.warm('speech-edit');
    });
    assert.deepEqual(await ev(() => [net, calls]), [[], []]);
    assert.ok(await ev(() => editor.providers.list('text-to-speech')[0].setup()), 'people are still asked');
    await ev(async () => {
      const kept = await caches.open('zonos3-web-models-v6');
      for (const m of ['backbone', 'zac']) {
        for (const s of ['0.bin', '1.bin']) {
          await kept.put(`${location.origin}/tiny/${m}/${s}`, new Response('x'));
        }
      }
      offer('downloaded');
      await editor.providers.warm('text-to-speech');
    });
    assert.deepEqual(await ev(() => [net, calls]), [[], ['init', 'speak']]);
    await ev(() => caches.delete('zonos3-web-models-v6'));
  });
  await test('speech on this computer: only offered where it can run, and the engine starts', async () => {
    const r = await ev(async () => {
      const s = sdk;
      const no = await s.canSpeakHere(undefined);
      const fake = (limits, info = {}) => ({ requestAdapter: async () => ({ limits, info }) });
      const big = { maxBufferSize: 4e9, maxStorageBufferBindingSize: 2e9 };
      return {
        none: no.ok,
        soft: await s.canSpeakHere(fake(big, { description: 'SwiftShader' })),
        small: await s.canSpeakHere(fake({ maxBufferSize: 1e8, maxStorageBufferBindingSize: 1e8 })),
        good: (await s.canSpeakHere(fake(big, { architecture: 'apple-m3' }))).ok,
      };
    });
    assert.equal(r.soft.ok, false);
    assert.equal(r.small.ok, false);
    assert.equal(r.good, true);
    // The real engine, asked for models that aren't there: it loads, its workers start, and it says so in plain words.
    const e = await ev(async () => {
      editor.consent.downloads.add('text-to-speech/zonos3-mini');
      editor.providers.register(sdk.browserSpeech({ models: `${location.origin}/nowhere/` }));
      return editor.providers
        .run('text-to-speech', { text: 'Hello', voice: 'imogen' }, { provider: 'zonos3-mini' })
        .done.then(
          () => 'done',
          (x) => x.message,
        );
    });
    assert.match(e, /could not be downloaded|WebGPU/, e);
  });
}
