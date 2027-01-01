/**
 * Builds what a static host serves, into demo-dist/.
 *
 * Without DOCS_SITE that is the demo, and nothing else. With DOCS_SITE=true, or the --site flag
 * that `npm run build:site` passes, it is a website and the guides, with the app under app/, and
 * the apps named in DOCS_APPS to download. See docs/hosting.md.
 * The settings come from the environment, or from .env.
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'demo-dist');
const own = existsSync(join(ROOT, '.env')) ? parseEnv(readFileSync(join(ROOT, '.env'), 'utf8')) : {};
const setting = (name) => (process.env[name] ?? own[name] ?? '').trim();

const stop = (...lines) => {
  console.error(`\n${lines.join('\n')}\n`);
  process.exit(1);
};
const run = (file, args, env = {}) => {
  const r = spawnSync(process.execPath, [join(ROOT, file), ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (r.status !== 0) {
    process.exit(r.status ?? 1);
  }
};
const vite = (...args) => run('node_modules/vite/bin/vite.js', ['build', ...args]);

const yes = (name) => /^(1|true|yes|on)$/i.test(setting(name));
/** `npm run build:site` passes --site: the whole website, whatever the settings say. */
const site = process.argv.includes('--site');
if (!site && !yes('DOCS_SITE')) {
  vite(...process.argv.slice(2));
  process.exit(0);
}

// --- the apps ---
/** What people download, and what each file is called on the page. */
const KINDS = {
  macos: { dmg: 'Disk image, for Apple silicon and Intel' },
  windows: { exe: 'Installer' },
  linux: { AppImage: 'AppImage, for most distributions', deb: 'Package for Debian and Ubuntu' },
  ios: { ipa: 'For devices in your team' },
};
const here = { darwin: ['macos', 'ios'], win32: ['windows'], linux: ['linux'] }[process.platform] ?? [];
const wanted = [
  ...new Set(
    setting('DOCS_APPS')
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean),
  ),
];
const unknown = wanted.filter((t) => !KINDS[t]);
if (unknown.length) {
  stop(`DOCS_APPS names "${unknown.join(', ')}". Choose from ${Object.keys(KINDS).join(', ')}.`);
}
const from = setting('DOCS_APPS_FROM');
const kindOf = (target, name) => Object.keys(KINDS[target]).find((end) => name.endsWith(`.${end}`));

/** Files in a folder for one system, in it or in a folder of its name. */
const filesIn = (folder, target) =>
  [join(folder, target), folder]
    .filter((at) => existsSync(at))
    .flatMap((at) => readdirSync(at).map((name) => join(at, name)))
    .filter((path) => kindOf(target, path) && statSync(path).isFile())
    .map((path) => ({ name: basename(path), size: statSync(path).size, path }));

async function released(where) {
  const [repository, tag] = where.split('@');
  const url = `https://api.github.com/repos/${repository}/releases/${tag ? `tags/${tag}` : 'latest'}`;
  const token = process.env.GITHUB_TOKEN;
  const r = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!r.ok) {
    stop(`There is no release to take the apps from: ${url} answered ${r.status}.`);
  }
  return (await r.json()).assets.map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url }));
}

const downloads = [];
const release = from.startsWith('github:') ? await released(from.slice(7)) : null;
const folder = from && !release ? resolve(ROOT, from) : null;
if (!from) {
  const elsewhere = wanted.filter((t) => !here.includes(t));
  if (elsewhere.length) {
    stop(
      `These apps can't be built on this computer: ${elsewhere.join(', ')}.`,
      'Apple’s need a Mac, and the one for Windows needs Windows. Either',
      '  leave them out of DOCS_APPS,',
      '  set DOCS_APPS_FROM=github:owner/repo to link to the files of its latest release, or',
      '  use the workflow .github/workflows/site.yml, which builds each on its own system.',
    );
  }
}
for (const target of wanted) {
  if (!from) {
    run('scripts/app.mjs', [target, '--yes']);
  }
  const files = release
    ? release.filter(({ name }) => kindOf(target, name))
    : filesIn(folder ?? join(ROOT, 'artifacts', 'app'), target);
  if (!files.length) {
    stop(
      `No file for ${target} in ${from || 'artifacts/app'}. Expected .${Object.keys(KINDS[target]).join(' or .')}`,
    );
  }
  for (const { name, size, path, url } of files) {
    downloads.push({
      target,
      name,
      size,
      about: KINDS[target][kindOf(target, name)],
      path,
      url: url ?? `downloads/${name}`,
    });
  }
}

// --- the pages ---
const base = `/${setting('DOCS_BASE').replace(/^\/|\/$/g, '')}/`.replace('//', '/');
run('node_modules/vitepress/bin/vitepress.js', ['build', 'docs', '--outDir', OUT], {
  DOCS_BASE: base,
  DOCS_DOWNLOADS: JSON.stringify(downloads.map(({ path: _path, ...d }) => d)),
});
vite('--outDir', join(OUT, 'app'));
if (yes('DOCS_SHOTS')) {
  // A page with last week's pictures is better than none, so this may fail.
  const r = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/shots.mjs'), join(OUT, 'app'), join(OUT, 'shots')],
    {
      cwd: ROOT,
      stdio: 'inherit',
    },
  );
  if (r.status !== 0) {
    console.warn(
      '\nDOCS_SHOTS: no new pictures could be taken, so the site has those from docs/public/shots.',
    );
    for (const name of readdirSync(join(ROOT, 'docs/public/shots'))) {
      copyFileSync(join(ROOT, 'docs/public/shots', name), join(OUT, 'shots', name));
    }
  }
}
for (const { path, name } of downloads) {
  if (path) {
    mkdirSync(join(OUT, 'downloads'), { recursive: true });
    copyFileSync(path, join(OUT, 'downloads', name));
  }
}
// GitHub Pages would leave out folders it takes for its own.
writeFileSync(join(OUT, '.nojekyll'), '');
console.log(
  `\nThe site is in demo-dist, to be served from ${base}${downloads.length ? `, with ${downloads.map((d) => d.name).join(', ')}` : ''}`,
);
