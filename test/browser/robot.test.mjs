/**
 * A robot that uses the editor with a real mouse and keyboard, at random, and after every action checks what a person would notice:
 * the timeline lists exactly what is in the film, the player shows exactly what the film is, buttons say what is going on, and nothing errors.
 *   npm run test:robot                    RUNS=12 STEPS=60
 *   SEED=7 STEPS=60 npm run test:robot    one run again, with its log
 */
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const RUNS = Number(process.env.RUNS ?? 12);
const STEPS = Number(process.env.STEPS ?? 60);
const PORT = process.env.PORT ?? '5194';
const shots = process.env.SHOTS;
let server;
let url = process.env.EDITOR_URL;
if (!url) {
  if (!process.env.NOBUILD) {
    execFileSync('npx', ['vite', 'build', '--config', 'test/browser/vite.config.ts', '--logLevel', 'error'], {
      stdio: 'inherit',
    });
  }
  server = spawn(
    'npx',
    [
      'vite',
      'preview',
      '--config',
      'test/browser/vite.config.ts',
      '--host',
      '127.0.0.1',
      '--port',
      PORT,
      '--strictPort',
      '--bypass-lock',
    ],
    { stdio: 'ignore', detached: true },
  );
  url = `http://127.0.0.1:${PORT}/`;
  for (
    let i = 0;
    i < 80 &&
    !(await fetch(url).then(
      (r) => r.ok,
      () => false,
    ));
    i++
  ) {
    await new Promise((r) => setTimeout(r, 250));
  }
}
const browser = await chromium.launch({
  channel: process.env.CHANNEL ?? 'chrome',
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
  ],
});
const dice = (seed) => {
  let s = seed >>> 0;
  const n = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { n, int: (a, b) => a + Math.floor(n() * (b - a + 1)), pick: (l) => l[Math.floor(n() * l.length)] };
};

/** Runs in the page. What is wrong right now, as sentences. */
function look() {
  const { engine, edits: E } = window.editor;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const bad = [];
  const $ = (q) => [...window.editor.root.shadowRoot.querySelectorAll(q)];
  const page = E.page();
  const root = E.root();
  const state = engine.store.state;
  const blocks = state.blocks;
  if (page === null) {
    return ['there is no film'];
  }
  const track = (id) => blocks[id].type === 'track';
  const want = blocks[root].children
    .flatMap((c) => (track(c) ? blocks[c].children : [c]))
    .sort((a, b) => a - b);
  const shown = $('.timeline .clip')
    .map((c) => Number(c.dataset.clip))
    .sort((a, b) => a - b);
  if ($('.timeline').length && String(want) !== String(shown)) {
    bad.push(`the timeline shows clips ${shown}, the film has ${want}`);
  }
  const says = $('.timeline .row.rest span').some((s) => /empty/i.test(s.textContent));
  if ($('.timeline').length && says !== !blocks[root].children.length) {
    bad.push(
      says ? 'the timeline says it is empty, but it is not' : 'the timeline is empty and does not say so',
    );
  }
  if (says && blocks[page].children.length) {
    bad.push('the timeline says it is empty while the film still has clips');
  }
  const invite = $('.stage .empty').length > 0;
  if ($('.stage').length && invite !== !blocks[page].children.length) {
    bad.push(
      invite ? 'the player says there is nothing, but there is' : 'the player does not say there is nothing',
    );
  }
  const length = B.getDuration(page);
  const playing = B.isPlaying(page);
  const button = $('.timeline .controls [data-id="play"], .timeline .controls .play')[0];
  if (playing && !(length > 0)) {
    bad.push('it plays a film without length');
  }
  if (button && /pause/i.test(button.title || button.getAttribute('aria-label') || '') !== playing) {
    bad.push(
      `the play button says “${button.title || button.getAttribute('aria-label')}” while it is ${playing ? 'playing' : 'stopped'}`,
    );
  }
  const under = (id, top) => {
    for (let at = id; at !== null && blocks[at]; at = blocks[at].parent) {
      if (at === top) {
        return true;
      }
    }
    return false;
  };
  for (const id of B.findAllSelected()) {
    if (!under(id, root)) {
      bad.push(
        `${blocks[id]?.type} ${id} is selected, but is not on the timeline that is open (it is in ${(() => {
          const l = [];
          for (let a = id; a !== null && blocks[a]; a = blocks[a].parent) {
            l.push(blocks[a].type + a);
          }
          return l.join(' < ');
        })()}; open is ${root})`,
      );
    }
  }
  const lit = $('.timeline .clip.selected').map((c) => Number(c.dataset.clip));
  for (const id of lit) {
    if (!B.isSelected(id)) {
      bad.push(`clip ${id} looks selected and is not`);
    }
  }
  // The document itself.
  const seen = new Set();
  const visit = (id, parent) => {
    const b = blocks[id];
    if (!b) {
      bad.push(`block ${id} is missing`);
      return;
    }
    if (seen.has(id)) {
      bad.push(`block ${id} is in two places`);
    }
    seen.add(id);
    if (b.parent !== parent) {
      bad.push(`${b.type} ${id} has the wrong parent`);
    }
    for (const [k, v] of Object.entries(b.props)) {
      if (typeof v === 'number' && !Number.isFinite(v)) {
        bad.push(`${b.type} ${id} ${k} is ${v}`);
      }
    }
    b.children.forEach((c) => visit(c, id));
  };
  visit(state.scene, null);
  for (const t of Object.values(blocks)) {
    if (t.type === 'track' && seen.has(t.id)) {
      const l = [...t.children].sort((a, b) => ev.start(a) - ev.start(b));
      l.forEach((c, i) => {
        const n = l[i + 1];
        const mix = B.getTransition(c);
        const over = n === undefined ? 0 : ev.end(c) - ev.start(n) - (mix === null ? 0 : B.getDuration(mix));
        if (!(ev.duration(c) > 0)) {
          bad.push(`clip ${c} lasts ${ev.duration(c)}`);
        }
        if (over > 0.005) {
          bad.push(`clips ${c} and ${n} overlap by ${over.toFixed(3)} s`);
        }
      });
    }
  }
  if (engine.runtime.lastError) {
    bad.push(`the player reports: ${engine.runtime.lastError}`);
  }
  return bad;
}
/** Runs in the page. The player's picture against a fresh drawing of the film: how far apart they are, 0 to 255. */
async function compare() {
  const { engine, edits: E } = window.editor;
  const B = engine.block;
  const page = E.page();
  const W = 96;
  const H = 54;
  const read = (src) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.fillRect(0, 0, W, H);
    const m = document.createElement('canvas');
    m.width = W * 5;
    m.height = H * 5;
    const y = m.getContext('2d');
    y.imageSmoothingQuality = 'high';
    y.fillRect(0, 0, W * 5, H * 5);
    y.drawImage(src, 0, 0, W * 5, H * 5);
    x.drawImage(m, 0, 0, W, H);
    return x.getImageData(0, 0, W, H).data;
  };
  if (page === null || B.isPlaying(page)) {
    return null;
  }
  const time = B.getPlaybackTime(page);
  const length = B.getDuration(page);
  const frame = 1 / B.getFloat(engine.scene.get(), 'scene/frameRate');
  const black = !(length > 0) || time > length + frame;
  const shown = Math.min(time, Math.max(0, length - frame / 2));
  const state = engine.store.state;
  let fresh;
  let first = null;
  if (black) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    fresh = read(c);
  } else {
    const b = await createImageBitmap(
      await B.export(page, { mimeType: 'image/png', time: shown, targetHeight: 540 }),
    );
    fresh = read(b);
    first = b;
  }
  let least = 1e9;
  const began = performance.now();
  while (performance.now() - began < 15000) {
    if (engine.store.state !== state || B.getPlaybackTime(page) !== time) {
      return null;
    }
    const live = await new Promise((ok) => {
      const off = engine.runtime.watchFrames((c) => {
        const d = read(c);
        setTimeout(() => off(), 0);
        ok(d);
      });
      setTimeout(() => ok(null), 700);
    });
    if (live === null) {
      if (engine.store.state !== state || !window.editor.root.shadowRoot.querySelector('.stage')) {
        return null;
      }
      continue;
    }
    // Blocks of the picture, so that a shifted edge doesn't count and a missing title does.
    let worst = 0;
    for (let y = 0; y < H; y += 6) {
      for (let x = 0; x < W; x += 6) {
        let d = 0;
        for (let v = 0; v < 6; v++) {
          for (let u = 0; u < 6; u++) {
            const k = ((y + v) * W + x + u) * 4;
            d +=
              Math.abs(live[k] - fresh[k]) +
              Math.abs(live[k + 1] - fresh[k + 1]) +
              Math.abs(live[k + 2] - fresh[k + 2]);
          }
        }
        worst = Math.max(worst, d / 108);
      }
    }
    least = Math.min(least, worst);
    if (least < 20) {
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const pic = async () => {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 270;
    const x = c.getContext('2d');
    await new Promise((ok) => {
      const off = engine.runtime.watchFrames((v) => {
        x.drawImage(v, 0, 0, 480, 270);
        setTimeout(() => off(), 0);
        ok();
      });
      setTimeout(ok, 700);
    });
    return c.toDataURL();
  };
  return {
    off: least,
    time,
    black,
    late: Math.round(performance.now() - began),
    ...(least >= 20
      ? {
          live: await pic(),
          first:
            first &&
            (() => {
              const c = document.createElement('canvas');
              c.width = 480;
              c.height = 270;
              c.getContext('2d').drawImage(first, 0, 0, 480, 270);
              return c.toDataURL();
            })(),
          want: black
            ? null
            : await B.export(page, { mimeType: 'image/png', time: shown, targetHeight: 270 }).then(
                (b) =>
                  new Promise((ok) => {
                    const r = new FileReader();
                    r.onload = () => ok(r.result);
                    r.readAsDataURL(b);
                  }),
              ),
        }
      : {}),
  };
}
/** Runs in the page. Everything that can be clicked, by kind, with where it is. */
function reach() {
  const s = window.editor.root.shadowRoot;
  const box = (e) => {
    const r = e.getBoundingClientRect();
    const x = Math.max(r.x, 0);
    const y = Math.max(r.y, 0);
    return { x, y, w: Math.min(r.right, innerWidth) - x, h: Math.min(r.bottom, innerHeight) - y };
  };
  const hit = (e, x, y) => {
    const t = s.elementFromPoint(x, y);
    return t && (e === t || e.contains(t));
  };
  const list = (q, name = (e) => e.dataset.id ?? e.title ?? e.textContent) =>
    [...s.querySelectorAll(q)]
      .filter((e) => !e.disabled)
      .map((e) => ({
        ...box(e),
        id: Number(e.dataset.clip),
        nest: e.classList.contains('nest'),
        on: e.classList.contains('selected'),
        name: String(name(e) || e.textContent || '')
          .trim()
          .slice(0, 40),
        e,
      }))
      .filter((b) => b.w > 4 && b.h > 4 && hit(b.e, b.x + b.w / 2, b.y + b.h / 2))
      .map(({ e, ...b }) => b);
  return {
    clips: list('.timeline .clip', (e) => e.getAttribute('aria-label')),
    stage: list('.stage'),
    ruler: list('.timeline .scale'),
    dock: list('.dock button'),
    cards: list('.panel.left .card button, .panel.left .card'),
    tools: list(
      '.timeline .controls button, .timeline .sequences button, .inside .out, .record button, .program button',
    ),
    heads: list('.timeline .head button'),
    menu: list('.menu button, .clip-menu button, [role=menu] button, [role=menuitem]'),
    panel: list('.panel.right button, .panel.right select, .panel.right input, .panel.left button'),
    handles: list('.handle, .spin'),
    dialog: list('.dialog button'),
    cuts: list('.timeline .blend'),
    source: list('.source .screen, .source .deck'),
    edit: list('.source button, .source ~ footer button, .editbar button'),
    lanes: list('.timeline .scroll, .timeline .tracks'),
    mask: list(
      '.mask-editor .point, .mask-editor .knob, .mask-editor .body, .mask-editor circle, .mask-editor .catch',
    ),
    editor: list('.editor'),
  };
}
/** Things that leave the page, wait for a person, or only make noise here. */
const SKIP =
  /upload|open a|import|export|download|save|replace|locate|generate|assistant|caption automatically|voiceover|record|mic|zip|preview|feature|shortcut|frame-export|snapshot|relink|install|font…|collect|fullscreen/i;
const KEYS = [
  'Space',
  'Space',
  'Delete',
  'Delete',
  'Backspace',
  'Control+a',
  'Control+a',
  'Control+z',
  'Control+z',
  'Control+Shift+z',
  'Control+k',
  'Control+Shift+k',
  'q',
  'w',
  'Control+c',
  'Control+v',
  'Control+Alt+v',
  'Enter',
  'Control+x',
  'Control+d',
  'Shift+Delete',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'Escape',
  'Control+g',
  'Control+Shift+g',
  'Control+l',
  'i',
  'o',
  ';',
  "'",
  'm',
  'j',
  'k',
  'l',
  'ArrowUp',
  'ArrowDown',
  'a',
  'Shift+a',
  'b',
  'n',
  'r',
  'c',
  'y',
  'u',
  'h',
  'z',
  't',
  'v',
  'v',
  'v',
  'v',
  'e',
  'd',
  '/',
  'x',
  '[',
  ']',
  'Shift+e',
  'Shift+k',
  'Shift+r',
  'f',
  'Alt+ArrowLeft',
  'Alt+ArrowRight',
  'Alt+ArrowUp',
  'Alt+ArrowDown',
  'Control+ArrowLeft',
  'Control+Shift+ArrowRight',
  'Control+Alt+ArrowLeft',
  'Alt+,',
  'Alt+Shift+.',
  'Control+Shift+v',
  'Control+Shift+d',
  'Control+r',
  'g',
  'Control+ArrowDown',
  'Control+Shift+Space',
];

/** Runs in the page. What the next action will be judged against. */
function before() {
  const { engine, edits: E } = window.editor;
  const B = engine.block;
  const blocks = engine.store.state.blocks;
  const f = window.editor.root.shadowRoot.activeElement;
  const page = E.page();
  return {
    typing: !!f && (/^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName) || f.isContentEditable),
    inPane: !!f?.closest?.('.panel, .source, .dialog, .menu, .mixer'),
    selected: B.findAllSelected(),
    clips: blocks[E.root()].children.flatMap((c) => (blocks[c].type === 'track' ? blocks[c].children : [c])),
    all: Object.keys(blocks).length,
    time: B.getPlaybackTime(page),
    length: B.getDuration(page),
    playing: B.isPlaying(page),
    busy: !!window.editor.root.shadowRoot.querySelector(
      '.dialog, .menu, [role=menu], .mask-editor, .preview-only',
    ),
    role: engine.editor.getRole(),
    source: !!window.editor.root.shadowRoot.querySelector('.pane.from.active'),
    doc: JSON.stringify(blocks),
    starts: Object.fromEntries(
      B.findAllSelected()
        .filter((x) => !engine.runtime.evaluator.isAutoTrack(blocks[x].parent))
        .map((x) => [x, engine.runtime.evaluator.start(x)]),
    ),
    split: (() => {
      const on = new Set(B.findAllSelected());
      return [...on].flatMap((x) => E.cuts.family(x)).filter((x) => !on.has(x));
    })(),
  };
}
/** What each action promises. Returns a complaint, or nothing. */
const PROMISES = {
  delete: (a, b) =>
    a.selected.length &&
    a.selected.every((id) => a.clips.includes(id)) &&
    b.clips.some((id) => a.selected.includes(id)) &&
    `Delete left ${b.clips.filter((id) => a.selected.includes(id))}`,
  all: (a, b) =>
    (b.selected.length !== b.clips.length || b.clips.some((id) => !b.selected.includes(id))) &&
    `Select all took ${b.selected.length} of ${b.clips.length} clips`,
  play: (a, b) =>
    a.length > 0.5 &&
    a.time < a.length - 2 &&
    !a.playing &&
    !b.playing &&
    `Space did not start it (at ${b.time.toFixed(2)} of ${b.length.toFixed(2)}, was ${a.time.toFixed(2)} of ${a.length.toFixed(2)})`,
  runs: (a, b) =>
    b.playing &&
    a.time < a.length - 0.1 &&
    b.time <= a.time &&
    `it says it plays, but time stands still (${a.time.toFixed(2)}, then ${b.time.toFixed(2)} of ${b.length.toFixed(2)})`,
  pick: (a, b, id) =>
    a.clips.includes(id) &&
    b.clips.includes(id) &&
    !b.selected.includes(id) &&
    `clip ${id} was clicked and is not selected (chosen before: ${a.selected}, after: ${b.selected})`,
  box: (a, b) =>
    b.selected.some((x) => !b.clips.includes(x))
      ? 'the box picked something that is not on the timeline'
      : b.split.length
        ? `the box took a group apart: ${b.split} was left out`
        : b.time !== a.time && !a.playing && 'the box moved the playhead',
  together: (a, b) => {
    const l = Object.keys(a.starts).filter((k) => k in b.starts);
    const by = l.map((k) => b.starts[k] - a.starts[k]);
    return a.selected.some((x) => !b.selected.includes(x))
      ? null
      : by.length > 1 && Math.max(...by) - Math.min(...by) > 0.002
        ? `clips moved together went ${by.map((v) => v.toFixed(2))} s`
        : null;
  },
  add: (a, b) => b.all <= a.all && b.doc === a.doc && 'picking it added nothing',
};

let failed = 0;
const kinds = new Map();
async function run(seed) {
  const d = dice(seed);
  const log = [];
  const errors = [];
  const query = d.pick([
    '',
    '',
    '?ui=advanced&side=design',
    '?ui=advanced',
    '?ui=minimal',
    '?empty',
    '?empty&ui=advanced',
  ]);
  const phone = !process.env.NOPHONE && d.n() < 0.15;
  const page = await browser.newPage(
    phone
      ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }
      : { viewport: { width: 1440, height: 900 } },
  );
  page.on('pageerror', (e) => errors.push(e.stack ?? e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) {
      errors.push(m.text());
    }
  });
  page.on('dialog', (x) => x.dismiss().catch(() => {}));
  /** What this run does most of. */
  const theme = d.pick(['', 'many', 'many', 'look', 'look', 'source', 'files']);
  const at = (b, fx = 0.5, fy = 0.5) => [b.x + b.w * fx, b.y + b.h * fy];
  const tell = (s) => {
    log.push(s);
    if (process.env.SEED) {
      console.log(`      ${log.length}. ${s}`);
    }
  };
  const drag = async ([x, y], dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) {
      await page.mouse.move(x + (dx * i) / 5, y + (dy * i) / 5);
    }
    await page.mouse.up();
  };
  let judge = null;
  let which = null;
  let was = null;
  async function act() {
    judge = null;
    const r = await page.evaluate(reach);
    const usable = (l) => l.filter((b) => !SKIP.test(b.name));
    const press = async (what, b, o = {}) => {
      tell(
        `${o.button === 'right' ? 'right-click' : o.clickCount === 2 ? 'double-click' : 'click'}${o.key ? ` with ${o.key}` : ''} ${what} “${b.name}”`,
      );
      if (o.key) {
        await page.keyboard.down(o.key);
      }
      if (phone && !o.button && !o.clickCount && !o.key) {
        await page.touchscreen.tap(...at(b, o.fx, o.fy));
      } else {
        await page.mouse.click(...at(b, o.fx, o.fy), o);
      }
      if (o.key) {
        await page.keyboard.up(o.key);
      }
    };
    if (r.dialog.length) {
      const b = d.pick(usable(r.dialog).length ? usable(r.dialog) : [null]);
      if (b && d.n() < 0.5) {
        return press('in the dialog', b);
      }
      tell('press Escape');
      return page.keyboard.press('Escape');
    }
    if (r.menu.length && d.n() < 0.8) {
      const l = usable(r.menu);
      if (l.length) {
        return press('in the menu', d.pick(l));
      }
    }
    const ways = [];
    const add = (n, f, of) => {
      if (of && of === theme) {
        n = n * 5 + 3;
      }
      for (let i = 0; i < n; i++) {
        ways.push(f);
      }
    };
    add(8, () => {
      const k = d.pick(KEYS);
      tell(`press ${k}`);
      judge = { Delete: 'delete', Backspace: 'delete', 'Control+a': 'all', Space: 'play' }[k] ?? null;
      return page.keyboard.press(k);
    });
    if (r.clips.length) {
      const c = () => d.pick(r.clips);
      const spot = () => ({ fx: 0.15 + d.n() * 0.7, fy: 0.3 });
      add(4, async () => {
        const b = c();
        const o = spot();
        which = b.id;
        judge = (await page.evaluate(
          ([x, y, id]) => {
            const s = window.editor.root.shadowRoot;
            const e = s.elementFromPoint(x, y);
            const c = e?.closest('.clip');
            return (
              !!c &&
              Number(c.dataset.clip) === id &&
              !e.closest('.blend, .marker, .trim, button:not(.clip), [data-cut]') &&
              !c.closest('.locked') &&
              !!s.querySelector('.tracks.tool-select')
            );
          },
          [...at(b, o.fx, o.fy), b.id],
        ))
          ? 'pick'
          : null;
        return press('clip', b, o);
      });
      add(1, () => press('clip', c(), { ...spot(), key: 'Shift' }));
      add(2, () => press('clip', c(), { ...spot(), clickCount: 2 }));
      add(3, () => press('clip', c(), { ...spot(), button: 'right' }));
      add(3, () => {
        const b = c();
        const dx = d.int(-250, 250);
        const dy = d.pick([0, 0, -34, 34, 70]);
        tell(`drag clip “${b.name}” by ${dx}, ${dy}`);
        return drag(at(b, 0.4, 0.3), dx, dy);
      });
      add(2, () => {
        const b = c();
        const end = d.n() < 0.5;
        const dx = d.int(-150, 150);
        tell(`drag the ${end ? 'end' : 'start'} of “${b.name}” by ${dx}`);
        return drag([end ? b.x + b.w - 2 : b.x + 2, b.y + b.h * 0.6], dx, 0);
      });
      add(3, async () => {
        await press('clip', c(), spot());
        await page.waitForTimeout(60);
        was = await page.evaluate(before);
        judge = 'delete';
        tell('press Delete');
        await page.keyboard.press('Delete');
      });
    }
    // A file from the desktop: footage, sound, pictures, and things that are none of these.
    add(1, async () => {
      const f = d.pick([
        ['surf.mp4', 'video/mp4'],
        ['music.mp3', 'audio/mpeg'],
        ['logo.svg', 'image/svg+xml'],
        ['photo.png', 'image/png'],
        ['notes.pdf', 'application/pdf'],
        ['broken.mp4', 'video/mp4'],
        ['empty.png', 'image/png'],
      ]);
      const on = d.n() < 0.5 && r.lanes.length ? at(r.lanes[0], 0.2 + d.n() * 0.6, d.n() * 0.9) : [700, 300];
      tell(`drop the file ${f[0]} at ${on.map(Math.round)}`);
      await page.evaluate(
        async ([[name, type], [x, y]]) => {
          let data;
          if (/surf|music/.test(name)) {
            data = await (await fetch(name)).blob();
          } else if (name === 'logo.svg') {
            data =
              '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><circle cx="150" cy="100" r="90" fill="#3b8"/></svg>';
          } else if (name === 'photo.png') {
            const c = new OffscreenCanvas(400, 300);
            const g = c.getContext('2d');
            g.fillStyle = '#c63';
            g.fillRect(0, 0, 400, 300);
            data = await c.convertToBlob();
          } else {
            data = name === 'empty.png' ? '' : 'not what it says';
          }
          const t = new DataTransfer();
          const s = window.editor.root.shadowRoot;
          t.items.add(new File([data], name, { type }));
          const on = s.elementFromPoint(x, y) ?? s.querySelector('.editor');
          for (const e of ['dragenter', 'dragover', 'drop']) {
            on.dispatchEvent(
              new DragEvent(e, {
                dataTransfer: t,
                bubbles: true,
                composed: true,
                cancelable: true,
                clientX: x,
                clientY: y,
              }),
            );
          }
        },
        [f, on],
      );
      await page.waitForTimeout(700, 'files');
    });
    // The source viewer: open something in it, mark it, and drag it onto the timeline.
    if (usable(r.cards).length) {
      add(1, () => press('card twice', d.pick(usable(r.cards)), { clickCount: 2 }), 'source');
    }
    if (r.source.length) {
      add(3, async () => {
        const a = at(r.source[0]);
        const to = r.lanes.length ? at(r.lanes[0], 0.15 + d.n() * 0.7, d.n() * 0.95) : [600, 700];
        tell(`drag from the source viewer to ${to.map(Math.round)}`);
        await drag(a, to[0] - a[0], to[1] - a[1]);
        await page.waitForTimeout(250, 'source');
      });
      add(1, () => press('source viewer', r.source[0], { fx: d.n(), fy: 0.5 }));
    }
    if (usable(r.edit).length) {
      add(3, () => press('source viewer button', d.pick(usable(r.edit))), 'source');
    }
    // Masks, corner pins and tilt.
    if (r.mask.length) {
      add(40, () => {
        const b = d.pick(r.mask);
        const dx = d.int(-80, 80);
        const dy = d.int(-60, 60);
        const twice = d.n() < 0.15;
        if (twice) {
          return press('mask point', b, { clickCount: 2 });
        }
        tell(`drag the mask’s ${b.name || 'part'} by ${dx}, ${dy}`);
        return drag(at(b), dx, dy);
      });
    }
    if (r.clips.length) {
      add(1, async () => {
        const how = d.pick(['mask', 'mask', 'mask', 'pin', 'tilt', 'keys']);
        const v = [d.n(), d.n()];
        const did = await page.evaluate(
          async ([how, v]) => {
            const { engine, edits: E } = window.editor;
            const B = engine.block;
            const now = E.now();
            const ev = engine.runtime.evaluator;
            const all = E.cuts
              .tracks()
              .flatMap((t) => E.cuts.clips(t))
              .filter((x) => B.getType(x).endsWith('/graphic') && ev.isActive(x, now));
            const id = all[Math.floor(v[0] * 0.999 * all.length)];
            if (id === undefined) {
              return null;
            }
            B.select(id);
            if (how === 'mask') {
              const m = E.masks.add(id, v[0] < 0.5 ? 'rectangle' : 'ellipse');
              window.editor.ui.setGlobalStateValue('nle.mask', { clip: id, mask: m });
            } else if (how === 'pin') {
              B.setBool(id, 'pin/enabled', !B.getBool(id, 'pin/enabled'));
            } else if (how === 'tilt') {
              E.set(id, 'tilt/x', v[0] * 3 - 1.5);
              E.set(id, 'tilt/y', v[1] * 6 - 3);
            } else {
              E.key(id, 'tilt/y');
              E.set(id, 'tilt/y', v[1]);
            }
            engine.editor.addUndoStep();
            return id;
          },
          [how, v],
        );
        if (did !== null) {
          tell(`${how} on clip ${did}`, 'look');
        }
      });
    }
    // Clips made reusable, copied, changed, spread and let go, among everything else.
    if (r.clips.length) {
      add(
        3,
        async () => {
          const did = await page.evaluate(
            async ([k, v]) => {
              const { engine, edits: E, commands } = window.editor;
              const B = engine.block;
              const C = engine.components;
              const l = E.cuts
                .tracks()
                .flatMap((t) => E.cuts.clips(t))
                .filter((c) => /\/(graphic|text|group)$/.test(B.getType(c)));
              if (!l.length) {
                return null;
              }
              const id = l[Math.floor(v[0] * l.length)];
              const main = C.isComponent(id) ? id : C.main(id);
              let what;
              if (main === null) {
                what = 'create';
                await commands.run('component.create', { clip: id });
              } else if (id === main) {
                what = v[1] < 0.8 ? 'add' : 'release';
                await commands.run(`component.${what}`, what === 'add' ? { component: id } : { clip: id });
              } else {
                what = ['push', 'reset', 'detach', 'original', 'add', 'paint'][k];
                if (what === 'paint') {
                  B.setOpacity(id, v[1]);
                } else {
                  await commands.run(`component.${what}`, what === 'add' ? { component: id } : { clip: id });
                }
              }
              engine.editor.addUndoStep();
              return `${what} on clip ${id}`;
            },
            [d.int(0, 5), [d.n(), d.n()]],
          );
          if (did) {
            tell(`reuse: ${did}`);
          }
        },
        'many',
      );
    }
    // A box around clips: it picks clips of this timeline, whole groups, and nothing else.
    if (r.lanes.length) {
      add(
        4,
        async () => {
          const l = r.lanes[0];
          const from = at(l, 0.15 + d.n() * 0.8, 0.1 + d.n() * 0.85);
          const to = at(l, 0.12 + d.n() * 0.85, 0.05 + d.n() * 0.9);
          if (
            !(await page.evaluate(
              ([x, y]) =>
                window.editor.root.shadowRoot.elementFromPoint(x, y)?.classList.contains('lane') &&
                !!window.editor.root.shadowRoot.querySelector('.tracks.tool-select'),
              from,
            ))
          ) {
            return;
          }
          tell(`drag a box from ${from.map(Math.round)} to ${to.map(Math.round)}`);
          await drag(from, to[0] - from[0], to[1] - from[1]);
          judge = 'box';
        },
        'many',
      );
    }
    if (r.clips.length > 1) {
      add(3, async () => {
        // Several clips, then something done to all of them.
        for (let i = d.int(1, 3); i--;) {
          await press('clip', d.pick(r.clips), { fx: 0.3, fy: 0.3, key: 'Shift' });
        }
        await page.waitForTimeout(40);
        const k = d.pick([
          'Control+g',
          'Control+g',
          'Control+Shift+g',
          'Delete',
          'Control+c',
          'Control+x',
          'Control+v',
          'Control+v',
          'Control+ArrowRight',
          'drag',
          'drag',
          'drag',
          'drag',
        ]);
        if (k !== 'drag') {
          was = await page.evaluate(before);
          tell(`press ${k}`);
          judge = k === 'Delete' ? 'delete' : null;
          return page.keyboard.press(k);
        }
        const on = (await page.evaluate(reach)).clips.filter((b) => b.on);
        if (!on.length) {
          return;
        }
        const b = d.pick(on);
        const dx = d.int(-300, 300);
        const dy = d.int(-120, 120);
        was = await page.evaluate(before);
        judge = 'together';
        tell(`drag ${on.length} clips by ${dx}, ${dy}`);
        return drag(at(b, 0.5, 0.3), dx, dy, 'many');
      });
    }
    if (r.clips.length) {
      add(1, async () => {
        tell('press Control+a, then Delete');
        await page.keyboard.press('Control+a');
        await page.waitForTimeout(40);
        await page.keyboard.press('Delete');
      });
    }
    {
      const nest = r.clips.filter((b) => b.nest);
      if (nest.length) {
        add(4, () => press('template', d.pick(nest), { fx: 0.3, fy: 0.3, clickCount: 2 }));
      }
    }
    add(1, () => {
      tell('press Space');
      judge = 'play';
      return page.keyboard.press('Space');
    });
    if (r.cuts.length) {
      add(1, () => press('transition', d.pick(r.cuts)));
    }
    if (r.ruler.length) {
      add(3, () => press('ruler', r.ruler[0], { fx: d.n() * 0.8, fy: 0.5 }));
    }
    if (usable(r.dock).length) {
      add(2, () => press('dock', d.pick(usable(r.dock))));
    }
    if (usable(r.cards).length) {
      add(4, async () => {
        await press('card', d.pick(usable(r.cards)));
        await page.waitForTimeout(350); /* One click or two? Footage waits that long to tell. */
      });
    }
    if (usable(r.tools).length) {
      add(4, () => press('tool', d.pick(usable(r.tools))));
    }
    if (usable(r.heads).length) {
      add(1, () => press('track header', d.pick(usable(r.heads))));
    }
    if (usable(r.panel).length) {
      add(3, () => press('panel', d.pick(usable(r.panel))));
    }
    if (!r.clips.length) {
      add(30, async () => {
        await page.evaluate(
          async (l) => {
            for (const [uri, start] of l) {
              await editor.commands.run('clip.media', { uri, kind: 'video', start, duration: 3 });
            }
            editor.engine.editor.addUndoStep();
          },
          [
            ['surf.mp4', 0],
            ['dawn.mp4', d.int(1, 4)],
            ['surf.mp4', d.int(4, 9)],
          ],
        );
        tell('put footage in');
        await page.waitForTimeout(300);
      });
    }
    if (r.stage.length) {
      add(2, () =>
        press('the picture', r.stage[0], {
          fx: 0.2 + d.n() * 0.6,
          fy: 0.2 + d.n() * 0.6,
          ...(d.n() < 0.2 ? { clickCount: 2 } : {}),
        }),
      );
      add(1, () => {
        const dx = d.int(-90, 90);
        const dy = d.int(-60, 60);
        tell(`drag on the picture by ${dx}, ${dy}`);
        return drag(at(r.stage[0], 0.5, 0.5), dx, dy);
      });
    }
    if (r.handles.length) {
      add(1, () => {
        const b = d.pick(r.handles);
        const dx = d.int(-60, 60);
        const dy = d.int(-60, 60);
        tell(`drag a handle by ${dx}, ${dy}`);
        return drag(at(b), dx, dy, 'look');
      });
    }
    return d.pick(ways)();
  }
  const problems = async (picture) => {
    let bad = [];
    for (let i = 0; i < 6; i++) {
      bad = await page.evaluate(look);
      if (!bad.length) {
        break;
      }
      await page.waitForTimeout(120);
    }
    if (errors.length) {
      bad.push(`error: ${errors[0].split('\n').slice(0, 5).join('\n        ')}`);
    }
    if (!bad.length && picture) {
      try {
        const c = await page.evaluate(compare);
        if (c?.late > 2500 && c.off < 20) {
          console.log(
            `      robot ${seed}: the picture took ${(c.late / 1000).toFixed(1)} s to catch up at ${c.time.toFixed(2)} s, after ${log.at(-1)}`,
          );
        }
        if (c && c.off >= 20) {
          bad.push(
            `the player does not show the film at ${c.time.toFixed(2)} s${c.black ? ', where there is nothing' : ''} (off by ${c.off.toFixed(0)})`,
          );
        }
        if (shots && c?.live) {
          for (const k of ['live', 'first', 'want']) {
            if (c[k]) {
              writeFileSync(`${shots}/robot-${seed}-${k}.png`, Buffer.from(c[k].split(',')[1], 'base64'));
            }
          }
        }
      } catch (e) {
        bad.push(`the film could not be drawn: ${e.message.split('\n')[0]}`);
      }
    }
    return bad;
  };
  try {
    await page.goto(
      url + query + (query.includes('empty') ? '' : query ? '&sample=launch' : '?sample=launch'),
    );
    await page.waitForFunction('window.editor?.engine', null, { timeout: 60000 });
    await page.waitForTimeout(700);
    if (d.n() < 0.6) {
      await page.evaluate(
        async (at) => {
          for (const start of at) {
            await editor.commands.run('clip.media', { uri: 'surf.mp4', kind: 'video', start, duration: 3 });
          }
          editor.engine.store.select([]);
          editor.engine.editor.addUndoStep();
          editor.engine.store.clearHistory();
        },
        [0, d.int(2, 8)],
      );
      tell('start with footage');
      await page.waitForTimeout(300);
    }
    // The editor listens to keys once it has been touched.
    {
      const { ruler } = await page.evaluate(reach);
      if (ruler.length) {
        await page.mouse.click(...at(ruler[0], 0.1, 0.5));
      }
    }
    const start = await page.evaluate(() => JSON.stringify(editor.engine.store.state.blocks));
    if (d.n() < 0.25) {
      // Some begin inside a template.
      const c = await page.evaluate(
        async (n) => {
          const l = await editor.engine.asset.findAssets('ly.img.template', { page: 0, perPage: 20 });
          const had = new Set(Object.keys(editor.engine.store.state.blocks));
          await editor.engine.asset.apply('ly.img.template', l.assets[n % l.assets.length]);
          editor.engine.editor.addUndoStep();
          editor.edits.enter(
            Object.keys(editor.engine.store.state.blocks)
              .filter((k) => !had.has(k))
              .map(Number)
              .find((k) => editor.engine.block.getType(k).endsWith('/group') && editor.edits.isNest(k)),
          );
          return l.assets[n % l.assets.length].id;
        },
        d.int(0, 5),
      );
      tell(`open the template ${c}`);
      await page.waitForTimeout(200);
    }
    if (theme === 'source' && !phone) {
      await page.evaluate(() => {
        editor.ui.setGlobalStateValue('nle.source', {
          uri: 'surf.mp4',
          kind: 'video',
          name: 'surf',
          width: 1280,
          height: 720,
          duration: 8,
        });
      });
      tell('open surf in the source viewer');
      await page.waitForTimeout(500);
    }
    let bad = await problems(true);
    for (let i = 0; i < STEPS && !bad.length; i++) {
      was = await page.evaluate(before);
      await act();
      await page.waitForTimeout(judge === 'play' ? 700 : d.pick([30, 30, 120, 350]));
      if (judge && !was.typing && !was.inPane && !was.busy && !was.source && was.role === 'Creator') {
        let no;
        for (let n = 0; n < 8; n++) {
          const is = await page.evaluate(before);
          no = PROMISES[judge](was, is, which) || (judge === 'play' && PROMISES.runs(was, is));
          if (!no) {
            break;
          }
          await page.waitForTimeout(150);
        }
        if (no) {
          bad = [no];
          break;
        }
      }
      if (d.n() < 0.06) {
        const no = await page.evaluate(() => {
          const { engine } = editor;
          const one = () => JSON.stringify(engine.store.state.blocks);
          engine.block.setPlaying(editor.edits.page(), false);
          engine.editor.addUndoStep();
          const a = one();
          if (!engine.editor.canUndo()) {
            return null;
          }
          engine.editor.undo();
          engine.editor.redo();
          return one() === a ? null : 'undo and redo do not lead back to the same film';
        });
        tell('undo and redo');
        if (no) {
          bad = [no];
          break;
        }
      }
      bad = await problems(i % 3 === 2 || /Delete|Backspace|\+z|\+x|empt/.test(log.at(-1)));
    }
    if (!bad.length) {
      // Saved and opened again it is the same film.
      bad = await page.evaluate(async () => {
        const { engine, edits: E } = editor;
        const B = engine.block;
        await editor.edits.enter(null);
        const tell = () => {
          const ev = engine.runtime.evaluator;
          const b = engine.store.state.blocks;
          const out = [];
          const visit = (id) => {
            if (b[id].type !== 'track') {
              out.push(`${b[id].type} ${ev.start(id).toFixed(3)} ${ev.duration(id).toFixed(3)}`);
            }
            b[id].children.forEach(visit);
          };
          visit(E.page());
          return out.join('|');
        };
        const a = tell();
        const saved = await engine.scene.saveToString();
        const other = await engine.constructor.init();
        await other.scene.loadFromString(saved);
        const again = await other.scene.saveToString();
        return again === saved ? [] : ['a saved project does not open as the same project'];
      });
    }
    if (!bad.length) {
      // All the way back.
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        const { engine, edits } = editor;
        engine.block.setPlaying(edits.page(), false);
        for (let i = 0; i < 500 && engine.editor.canUndo(); i++) {
          engine.editor.undo();
        }
      });
      await page.waitForTimeout(200);
      tell('undo everything');
      bad = await problems(true);
      const end = await page.evaluate(() => JSON.stringify(editor.engine.store.state.blocks));
      const strip = (s) =>
        JSON.stringify(
          Object.fromEntries(Object.entries(JSON.parse(s)).map(([k, b]) => [k, { ...b, meta: undefined }])),
        );
      if (!bad.length && strip(end) !== strip(start)) {
        bad.push('undoing everything does not lead back to the start');
      }
    }
    if (bad.length) {
      failed++;
      const key = bad[0].replace(/[\d.,]+/g, '#').slice(0, 90);
      kinds.set(key, [...(kinds.get(key) ?? []), seed]);
      console.log(
        `FAIL  robot ${seed} (${query || 'default'}), after ${log.length} actions\n      ${bad.slice(0, 4).join('\n      ')}\n      last: ${log.slice(-8).join(' → ')}`,
      );
      if (shots) {
        await page.screenshot({ path: `${shots}/robot-${seed}.png` });
      }
    } else {
      console.log(
        `ok    robot ${seed} (${query || 'default'}${theme && `, ${theme}`}${phone ? ', phone' : ''}), ${log.length} actions`,
      );
    }
  } catch (e) {
    failed++;
    console.log(
      `FAIL  robot ${seed} (${query || 'default'}): ${String(e.stack ?? e)
        .split('\n')
        .slice(0, 5)
        .join('\n      ')}\n      last: ${log.slice(-6).join(' → ')}`,
    );
  } finally {
    await page.close();
  }
}
const first = Number(process.env.FIRST ?? 1);
const seeds = process.env.SEED
  ? process.env.SEED.split(',').map(Number)
  : Array.from({ length: RUNS }, (_, i) => first + i);
const until = Date.now() + Number(process.env.SECONDS ?? 1e6) * 1000;
await Promise.all(
  Array.from({ length: Math.min(seeds.length, Number(process.env.JOBS ?? 2)) }, async () => {
    while (seeds.length && Date.now() < until) {
      await run(seeds.shift());
    }
  }),
);
await browser.close();
try {
  if (server) {
    process.kill(-server.pid);
  }
} catch {
  /* It had stopped. */
}
for (const [k, l] of kinds) {
  console.log(`  ${l.length} × ${k}   (seeds ${l.join(', ')})`);
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
