/** Play always starts, whatever the browser does with sound. Run through editor.test.mjs. */
import assert from 'node:assert/strict';

export async function start({ test, open, ev }) {
  /** Play for a while: where the playhead got to, and the loudest moment. */
  const play = (from, ms) =>
    ev(
      async ([from, ms]) => {
        const p = E.page();
        let top = 0;
        B.setPlaybackTime(p, from);
        B.setPlaying(p, true);
        for (const t0 = performance.now(); performance.now() - t0 < ms;) {
          await new Promise((r) => setTimeout(r, 50));
          top = Math.max(top, ...engine.runtime.soundLevel(p));
        }
        const at = B.getPlaybackTime(p);
        B.setPlaying(p, false);
        return { gone: at - from, top };
      },
      [from, ms],
    );
  await test('play starts although the sound device stands still, and sound joins in later', async () => {
    await open('?sample=reel');
    await ev(() => {
      const d = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime');
      window.free = false;
      let held = 0;
      Object.defineProperty(AudioContext.prototype, 'currentTime', {
        configurable: true,
        get() {
          const t = d.get.call(this);
          if (!window.free) {
            held = t;
          }
          return window.free ? t : held && 0;
        },
      });
    });
    const r = await play(2, 2500);
    assert.ok(r.gone > 1 && r.gone < 3, JSON.stringify(r));
    await ev(() => {
      delete AudioContext.prototype.currentTime;
    });
    const s = await play(97.2, 3000);
    assert.ok(s.gone > 1.5 && s.top > 0.005, JSON.stringify(s));
  });
  await test('sound plays although workers cannot decode it, and although one goes silent', async () => {
    for (const how of ['deaf', 'mute', 'none']) {
      await open('?sample=reel');
      await ev((how) => {
        const W = Worker;
        window.Worker = class extends W {
          constructor(u) {
            if (how === 'none') {
              throw new Error('not here');
            }
            super(how === 'deaf' ? URL.createObjectURL(new Blob(['postMessage({ id: 0, ok: false })'])) : u);
          }

          postMessage(m, t) {
            if (how !== 'mute' || !m.packets) {
              super.postMessage(m, t);
            }
          }
        };
      }, how);
      const r = await play(97.2, 3500);
      assert.ok(r.gone > 1.5 && r.top > 0.005, `${how} ${JSON.stringify(r)}`);
    }
  });
  await test('the pop of the leader sounds where a page may not fetch data addresses', async () => {
    await open('?sample=reel');
    await ev(() => {
      const f = window.fetch;
      window.fetch = (u, o) =>
        String(u?.url ?? u).startsWith('data:') ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o);
    });

    // The pop lasts one frame, so everything the mix gives out is listened to, not a look now and then.
    await play(5, 200);
    await ev(() => {
      const from = engine.runtime.sound.graph.tap(E.page());
      const all = from.context.createScriptProcessor(1024, 2, 1);
      all.onaudioprocess = (e) => {
        for (const v of e.inputBuffer.getChannelData(0)) {
          window.loudest = Math.max(window.loudest, Math.abs(v));
        }
      };
      from.connect(all);
      all.connect(from.context.destination);
    });
    for (let n = 0; n < 6; n++) {
      await ev(() => {
        window.loudest = 0;
      });
      const r = await play(5.4, 1400);
      const top = await ev(() => window.loudest);
      assert.ok(top > 0.05, `${n} ${top} ${JSON.stringify(r)}`);
    }
  });
}
