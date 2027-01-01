/** Builds, then writes the installable tarball to artifacts/. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';

process.chdir(new URL('..', import.meta.url).pathname);
await import('./build.mjs');
mkdirSync('artifacts', { recursive: true });
const [{ filename, size, files }] = JSON.parse(
  execFileSync('npm', ['pack', '--json', '--pack-destination', 'artifacts'], { encoding: 'utf8' }),
);
console.log(`artifacts/${filename}  ${(size / 1e6).toFixed(1)} MB, ${files.length} files`);

// Installed the way someone else would, in an empty folder, with everything it depends on.
const at = mkdtempSync(join(tmpdir(), 'mixframe-'));
try {
  writeFileSync(join(at, 'package.json'), '{ "private": true, "type": "module" }');
  execFileSync(
    'npm',
    ['install', '--no-audit', '--no-fund', '--ignore-scripts', resolve('artifacts', filename)],
    { cwd: at, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "const { openaiProxy } = await import('@mixframe/sdk/server'); if (typeof openaiProxy !== 'function') throw new Error('The server package is incomplete'); const { createInference } = await import('@mixframe/sdk/inference'), ai = createInference(); ai.providers.register('text-to-image', { id: 'mine', run: (i) => ({ text: i.prompt }) }); if ((await ai.run('image', { prompt: 'hi' })).text !== 'hi') throw new Error('Models do not run on a server');",
    ],
    { cwd: at, stdio: 'inherit' },
  );
  writeFileSync(
    join(at, 'index.html'),
    '<div id="editor"></div><script type="module" src="/main.js"></script>',
  );
  writeFileSync(
    join(at, 'main.js'),
    "import { Mixframe } from '@mixframe/sdk';\nimport '@mixframe/sdk/element';\nMixframe.create('#editor', { speech: { browser: true }, transcription: { browser: true } });",
  );
  await build({
    root: at,
    configFile: false,
    logLevel: 'error',
    build: { target: 'es2022', chunkSizeWarningLimit: 9000 },
  });
  console.log('installs and builds in an empty project');
} finally {
  rmSync(at, { recursive: true, force: true });
}
