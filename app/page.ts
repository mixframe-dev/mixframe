/** The editor inside the app for Mac, Windows, Linux, iPad and iPhone. */
// Draws without compiling code at run time, which this page forbids.
import 'pixi.js/unsafe-eval';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Mixframe } from '../src/editor/sdk';
import { ALL_APPS, Suite } from '../src/suite.entry';
import { ask, type Chosen, diskPlace, exportTo, kindOf, phone, pickMedia, safe, standIn } from './disk';

const missing = (uris: string[]): void => {
  setTimeout(() => {
    const { editor } = suite;
    if (!editor) {
      return;
    }
    void editor.edits.interchange.media.check().then(() => editor.invalidate());
    editor.ui.showNotification({
      type: 'warning',
      message: `${uris.length === 1 ? 'One file' : `${uris.length} files`} can’t be found. Locate them under Project, Manage media`,
      duration: 'long',
    });
  }, 500);
};
/** Only media stays on the disk. Anything the editor reads as text, such as subtitles, comes through the page. */
const choosing = ({ utils }: Mixframe): void => {
  const usual = utils.pickFiles.bind(utils);
  utils.pickFiles = (accept, many = true) => {
    const all = accept.split(',').map((a) => a.trim());
    const kinds = all.map((a) => /^(video|audio|image)\//.exec(a)?.[1]);
    return kinds.every(Boolean) ? pickMedia([...new Set(kinds as string[])], many) : usual(accept, many);
  };
};
const suite: Suite = await Suite.create('#app', {
  use: ALL_APPS,
  apps: Object.fromEntries(ALL_APPS.map((id) => [id, { places: { own: [diskPlace(id, { missing })] } }])),
  exportTo,
  connections: { keep: safe },
  speech: { browser: { preload: 'downloaded' } },
  transcription: { browser: { preload: 'downloaded' }, background: 'downloaded' },
  cutout: { browser: true },
  ui: { features: { presetSwitch: true } },
  onOpen: choosing,
});
Object.assign(window, { suite });
Object.defineProperty(window, 'editor', { get: () => suite.editor, configurable: true });

const field = (): boolean => {
  let e = document.activeElement;
  while (e?.shadowRoot?.activeElement) {
    e = e.shadowRoot.activeElement;
  }
  return e instanceof HTMLElement && (e.isContentEditable || /^(INPUT|TEXTAREA)$/.test(e.tagName));
};
const quietly = (what: Promise<unknown>): void =>
  void what.catch((e: Error) => {
    if (e.name !== 'AbortError') {
      suite.editor?.ui.showNotification({ type: 'error', message: e.message });
    }
  });
const undo = (way: 'undo' | 'redo'): unknown =>
  field() ? document.execCommand(way) : suite.editor?.engine.editor[way]();
const does: Record<string, () => unknown> = {
  apps: () => suite.home(),
  pick: async () => {
    const id = await ask<string | null>('pick_project');
    if (id) {
      await open(id);
    }
  },
  projects: () => suite.editor?.home.leave(),
  save: () => suite.editor?.actions.run('saveScene'),
  undo: () => undo('undo'),
  redo: () => undo('redo'),
};
/** Opens a project in the editor it is for. */
const open = async (id: string): Promise<void> => {
  // What is open now is put away first, and may ask to stay.
  if (suite.editor && !(await suite.editor.home.settle())) {
    return;
  }
  await suite.open(await kindOf(id), { place: 'disk', id });
};
await listen<string>('open', ({ payload }) => quietly(open(payload)));
await listen<string>('menu', ({ payload }) => quietly(Promise.resolve().then(() => does[payload]?.())));
await listen('flush', async () => {
  const { editor } = suite;
  await editor?.project.flush();
  await ask('leave', {
    exporting: editor?.exports.busy ?? false,
    failed: editor?.project.unsaved ? editor.project.state.message || 'They could not be written' : null,
  });
});
// Files dropped from Finder or Explorer arrive here with their addresses, so they are passed on as if the page had been given them.
await listen<[Chosen[], number, number]>('dropped', ({ payload: [list, x, y] }) => {
  let at: Element | null = document.elementFromPoint(x, y);
  while (at?.shadowRoot?.elementFromPoint(x, y)) {
    at = at.shadowRoot.elementFromPoint(x, y);
  }
  const files = list.map(standIn);
  const data = {
    files,
    types: ['Files'],
    items: [],
    effectAllowed: 'all',
    dropEffect: 'copy',
    getData: () => '',
  };
  const send = (type: string): void => {
    const e = new DragEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: x,
      clientY: y,
    });
    Object.defineProperty(e, 'dataTransfer', { value: data });
    at?.dispatchEvent(e);
  };
  if (files.length) {
    send('dragover');
    send('drop');
  }
});
// A phone may end the app at any time once it is out of sight.
if (phone) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void suite.editor?.project.flush();
    }
  });
}
const first = await invoke<string | null>('waiting');
if (first) {
  quietly(open(first));
}
