/** Drives the app on Linux through WebKit's own WebDriver (`apt install webkit2gtk-driver`). */
import { spawn } from 'node:child_process';

export async function drive(app, env = {}, args = []) {
  const port = 4600 + Math.floor(Math.random() * 300);
  const at = `http://127.0.0.1:${port}`;
  const log = [];
  const driver = spawn('WebKitWebDriver', [`--port=${port}`], {
    env: { ...process.env, LANG: process.env.LANG ?? 'C.UTF-8', TAURI_WEBVIEW_AUTOMATION: 'true', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const s of [driver.stdout, driver.stderr]) {
    s.on('data', (d) => log.push(String(d)));
  }
  const call = async (method, path, body) => {
    const r = await fetch(at + path, {
      method,
      ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
    });
    const { value } = await r.json();
    if (!r.ok) {
      throw new Error(`${value?.error}: ${value?.message}`);
    }
    return value;
  };
  for (let i = 0; ; i++) {
    try {
      await fetch(`${at}/status`);
      break;
    } catch (e) {
      if (i > 50) {
        throw e;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const { sessionId } = await call('POST', '/session', {
    capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: app, args } } },
  });
  const s = `/session/${sessionId}`;
  await call('POST', `${s}/timeouts`, { script: 120000 });
  return {
    log,
    /** Runs a function in the page and waits for what it promises. */
    async run(f, ...given) {
      const r = await call('POST', `${s}/execute/async`, {
        script: `const done = arguments[arguments.length - 1], given = [...arguments].slice(0, -1); Promise.resolve().then(() => (${f})(...given)).then((value) => done({ value }), (e) => done({ error: e.name + ': ' + e.message + '\\n' + e.stack }));`,
        args: given,
      });
      if (r?.error) {
        throw new Error(r.error);
      }
      return r?.value;
    },
    picture: async () => Buffer.from(await call('GET', `${s}/screenshot`), 'base64'),
    async stop() {
      await call('DELETE', s).catch(() => {});
      driver.kill();
    },
  };
}
export const until = async (f, what, ms = 60000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    const v = await f();
    if (v) {
      return v;
    }
  }
  throw new Error(`Waited too long for ${what}`);
};
