/**
 * Makes the app from nothing: checks this computer, gets what is missing, builds, and says where the result is.
 *   npm run make:app             for the computer it runs on
 *   npm run make:app:macos       .app and .dmg, for Apple silicon and Intel
 *   npm run make:app:windows     an installer
 *   npm run make:app:linux       .deb and .AppImage
 *   npm run make:app:ios         an .ipa, or with `-- --simulator` an app for the simulator
 *   npm run dev:app              opens it, and reloads with every change
 * `-- --yes` installs Rust without asking. `-- --quick` builds for this computer's own processor only.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const APP = join(ROOT, 'app');
const TAURI = join(APP, 'src-tauri');
const OUT = join(ROOT, 'artifacts', 'app');
const here = { darwin: 'macos', win32: 'windows', linux: 'linux' }[process.platform];
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const target = args.find((a) => !a.startsWith('-')) ?? here;
const win = here === 'windows';
process.env.PATH = [join(homedir(), '.cargo', 'bin'), process.env.PATH].join(delimiter);

const say = (text) => console.log(`\n\x1b[1m${text}\x1b[0m`);
const stop = (...lines) => {
  console.error(
    `\n\x1b[31m${lines[0]}\x1b[0m${lines
      .slice(1)
      .map((l) => `\n${l}`)
      .join('')}\n`,
  );
  process.exit(1);
};
/** npm and npx are scripts on Windows, which need a shell. */
const run = (command, list, cwd = ROOT, env = {}) => {
  const r = spawnSync(command, list, {
    cwd,
    stdio: 'inherit',
    shell: win && /^np[mx]$/.test(command),
    env: { ...process.env, ...env },
  });
  if (r.status !== 0) {
    stop(`This step failed: ${command} ${list.join(' ')}`, 'What went wrong is in the lines above.');
  }
};
const read = (command, list) => {
  const r = spawnSync(command, list, { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};
async function agree(question) {
  if (flag('yes')) {
    return true;
  }
  if (!process.stdin.isTTY) {
    return false;
  }
  const line = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await line.question(`${question} [Y/n] `);
  line.close();
  return !/^n/i.test(answer.trim());
}

// --- whether it can be done here ---
const needs = { macos: 'macos', ios: 'macos', windows: 'windows', linux: 'linux', dev: here }[target];
if (!needs) {
  stop(`There is no "${target}". Choose macos, windows, linux, ios or dev.`);
}
if (needs !== here) {
  const name = { macos: 'a Mac', windows: 'Windows', linux: 'Linux' }[needs];
  stop(
    `The ${target} app can only be made on ${name}.`,
    'GitHub can do it for you as well: run the workflow “App” under Actions, and download what it makes.',
  );
}
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 19)) {
  stop(`Node ${process.versions.node} is too old.`, 'Install Node 20.19 or newer from https://nodejs.org');
}

say('1 of 4  Checking this computer');
if (here === 'macos') {
  if (read('xcode-select', ['-p']) === null) {
    spawnSync('xcode-select', ['--install'], { stdio: 'ignore' });
    stop(
      'Apple’s command line tools are missing. Their installer has just opened.',
      'Run this again when it is done.',
    );
  }
  if (target === 'ios') {
    if (!read('xcodebuild', ['-version'])) {
      stop(
        'The iPhone and iPad app needs Xcode itself, from the App Store.',
        'Open it once, then run this again.',
      );
    }
    if (!read('pod', ['--version'])) {
      stop('CocoaPods is missing.', 'Install it with `brew install cocoapods`, then run this again.');
    }
  }
}
if (here === 'linux') {
  const lacks = ['webkit2gtk-4.1', 'librsvg-2.0'].filter((p) => read('pkg-config', ['--exists', p]) === null);
  if (lacks.length) {
    stop(
      `These system libraries are missing: ${lacks.join(', ')}`,
      'On Debian and Ubuntu:',
      '  sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libssl-dev file',
      'Others: https://v2.tauri.app/start/prerequisites/#linux',
    );
  }
}
if (win) {
  const where = join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio\\Installer\\vswhere.exe',
  );
  const tools = ['-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'];
  if (!existsSync(where) || !read(where, [...tools, '-property', 'installationPath'])) {
    stop(
      'Microsoft’s C++ Build Tools are missing.',
      'Install them with “Desktop development with C++” from https://visualstudio.microsoft.com/visual-cpp-build-tools/',
      'Then run this again.',
    );
  }
}
if (!read('cargo', ['--version'])) {
  if (!(await agree('Rust is missing. Install it now, from rustup.rs?'))) {
    stop('Rust is missing.', 'Get it from https://rustup.rs, or add `-- --yes` to have it installed.');
  }
  if (win) {
    const file = join(process.env.TEMP ?? homedir(), 'rustup-init.exe');
    run('curl', ['-sSfL', '-o', file, 'https://win.rustup.rs/x86_64']);
    run(file, ['-y', '--profile', 'minimal']);
  } else {
    execFileSync(
      'sh',
      ['-c', "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal"],
      { stdio: 'inherit' },
    );
  }
}
console.log(`Node ${process.versions.node}, ${read('cargo', ['--version'])}`);

const both = target === 'macos' && !flag('quick');
const triples = {
  macos: both ? ['aarch64-apple-darwin', 'x86_64-apple-darwin'] : [],
  ios: ['aarch64-apple-ios', 'aarch64-apple-ios-sim'],
}[target];
if (triples?.length) {
  if (!read('rustup', ['--version'])) {
    stop(
      'This Rust did not come from rustup, so it can’t build for other processors.',
      target === 'macos' ? 'Add `-- --quick` to build for this Mac only.' : 'Get it from https://rustup.rs',
    );
  }
  run('rustup', ['target', 'add', ...triples]);
}

say('2 of 4  Getting the packages');
for (const at of [ROOT, APP]) {
  // Installed anew only when something changed since the last time.
  const lock = join(at, 'package-lock.json');
  const done = join(at, 'node_modules', '.package-lock.json');
  if (existsSync(done) && statSync(done).mtimeMs >= statSync(lock).mtimeMs) {
    console.log(`${basename(at)}: already there`);
  } else {
    run('npm', ['ci', '--no-audit', '--no-fund'], at);
  }
}

const tauri = (...list) => run('npx', ['tauri', ...list], APP);
if (target === 'dev') {
  say('3 of 4  Opening the app. The first time takes a few minutes');
  tauri('dev');
  process.exit(0);
}

say('3 of 4  Building. The first time takes several minutes');
const kinds = {
  macos: {
    args: [...(both ? ['--target', 'universal-apple-darwin'] : []), '--bundles', 'app,dmg'],
    at: `target/${both ? 'universal-apple-darwin/' : ''}release/bundle`,
    files: /^(macos|dmg)[\\/][^\\/]+\.(app|dmg)$/,
  },
  windows: { args: ['--bundles', 'nsis'], at: 'target/release/bundle', files: /^nsis[\\/][^\\/]+\.exe$/ },
  linux: {
    args: ['--bundles', 'deb,appimage'],
    at: 'target/release/bundle',
    files: /^(deb|appimage)[\\/][^\\/]+\.(deb|AppImage)$/,
  },
  ios: { at: 'gen/apple/build', files: /^(?!.*\.app[\\/]).*\.(ipa|app)$/ },
}[target];
const from = join(TAURI, kinds.at);
// Results of an earlier version would be taken for this one's.
rmSync(from, { recursive: true, force: true });
if (target === 'ios') {
  if (!flag('simulator') && !process.env.APPLE_DEVELOPMENT_TEAM) {
    stop(
      'An app for a real iPhone or iPad has to be signed.',
      'Set APPLE_DEVELOPMENT_TEAM to your team’s id, or add `-- --simulator` for the simulator.',
    );
  }
  if (!existsSync(join(TAURI, 'gen', 'apple'))) {
    tauri('ios', 'init', '--ci');
  }
  tauri('ios', 'build', '--ci', ...(flag('simulator') ? ['--target', 'aarch64-sim'] : []));
} else {
  tauri('build', ...kinds.args);
}

say('4 of 4  Collecting');
const made = existsSync(from)
  ? readdirSync(from, { recursive: true }).filter((f) => kinds.files.test(f))
  : [];
if (!made.length) {
  stop(`The build finished, but nothing is in ${from}`);
}
rmSync(join(OUT, target), { recursive: true, force: true });
mkdirSync(join(OUT, target), { recursive: true });
for (const file of made) {
  const to = join(OUT, target, basename(file));
  if (statSync(join(from, file)).isDirectory()) {
    // The links inside an .app are part of its signature.
    cpSync(join(from, file), to, { recursive: true, verbatimSymlinks: true });
  } else {
    copyFileSync(join(from, file), to);
  }
}
say('Done');
for (const file of made) {
  console.log(join('artifacts', 'app', target, basename(file)));
}
if (target === 'macos') {
  console.log(`\nOpen it with: open "${join('artifacts', 'app', 'macos', 'Mixframe.app')}"`);
}
