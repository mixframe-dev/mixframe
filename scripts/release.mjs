/**
 * Checks, tests, builds and packs. Publishes only when NPM_TOKEN is set; without it nothing leaves
 * this machine. NPM_TAG picks the dist-tag and NPM_REGISTRY another registry.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.chdir(new URL('..', import.meta.url).pathname);
const run = (cmd, args, env = {}) =>
  execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
run('npm', ['run', 'typecheck']);
run('npm', ['test']);
run('node', ['scripts/pack.mjs']);
const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'));
const { NPM_TOKEN, NPM_TAG = 'latest', NPM_REGISTRY = 'https://registry.npmjs.org/' } = process.env;
if (!NPM_TOKEN) {
  console.log('NPM_TOKEN is not set, so nothing was published.');
  process.exit(0);
}
const dir = mkdtempSync(join(tmpdir(), 'npm-'));
const rc = join(dir, 'npmrc');
try {
  // The file names the variable rather than holding the token.
  writeFileSync(
    rc,
    `${NPM_REGISTRY.replace(/^https?:/, '').replace(/\/?$/, '/')}:_authToken=\${NPM_TOKEN}\n`,
  );
  const tarball = `./artifacts/${name.replace('@', '').replace('/', '-')}-${version}.tgz`;
  run(
    'npm',
    [
      'publish',
      tarball,
      '--tag',
      NPM_TAG,
      '--registry',
      NPM_REGISTRY,
      '--access',
      process.env.NPM_ACCESS ?? 'public',
    ],
    { NPM_CONFIG_USERCONFIG: rc },
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
