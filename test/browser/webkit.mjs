/** A small driver for WebKit through WebKitWebDriver (package `webkit2gtk-driver`), for the parts of the suite that matter most in Safari. */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

export async function webkit({
  port = 4477,
  width = 1440,
  height = 900,
  browser = '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser',
} = {}) {
  const display = `:${90 + Math.floor(Math.random() * 9)}`;
  const screen = spawn('Xvfb', [display, '-screen', '0', `${width}x${height + 100}x24`], { stdio: 'ignore' });
  const driver = spawn('WebKitWebDriver', [`--port=${port}`], {
    env: {
      ...process.env,
      DISPLAY: display,
      WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1',
      LIBGL_ALWAYS_SOFTWARE: '1',
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const j = await r.json();
    if (j.value?.error) {
      throw new Error(`${j.value.error}: ${j.value.message}`);
    }
    return j.value;
  };
  for (
    let i = 0;
    i < 40 &&
    !(await fetch(`${base}/status`).then(
      (r) => r.ok,
      () => false,
    ));
    i++
  ) {
    await new Promise((r) => setTimeout(r, 150));
  }
  const { sessionId } = await call('POST', '/session', {
    capabilities: {
      alwaysMatch: {
        'webkitgtk:browserOptions': {
          binary: browser,
          args: ['--automation', `--geometry=${width}x${height}`, '--autoplay-policy=allow'],
        },
      },
    },
  });
  const s = `/session/${sessionId}`;
  await call('POST', `${s}/timeouts`, { script: 110000, pageLoad: 60000 });
  const ev = async (fn, arg) => {
    const r = await call('POST', `${s}/execute/async`, {
      script:
        `const done = arguments[arguments.length - 1]; (async () => (${fn.toString()})(arguments[0]))().then((v) => done({ ok: v }), (e) => done({ bad: String(e && e.stack || e), message: String(e && e.message || e) }));`
          .replace('(async () =>', '(async (...a) =>')
          .replace('(arguments[0]))()', '(a[0]))(arguments[0])'),
      args: [arg ?? null],
    });
    if (r && 'bad' in r) {
      throw new Error(`${r.message}\n${r.bad}`);
    }
    return r?.ok;
  };
  return {
    ev,
    open: (url) => call('POST', `${s}/url`, { url }),
    shot: async (file) => writeFileSync(file, Buffer.from(await call('GET', `${s}/screenshot`), 'base64')),
    actions: (actions) => call('POST', `${s}/actions`, { actions }),
    close: async () => {
      await call('DELETE', s).catch(() => {});
      driver.kill();
      screen.kill();
    },
  };
}
