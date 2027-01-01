/** Timelines from and for other editors, and the files a project uses. */
import {
  FORMATS,
  guessRate,
  type ImportResult,
  type MediaEntry,
  TIMELINE_FILES,
  type TimelineFormat,
} from '../../scene/interchange';
import type { CutNote } from '../../scene/interchange/model';
import { fromTimecode, rateOf, toTimecode } from '../../scene/interchange/time';
import { report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
/** The same note on ten clips is one line. */
export function grouped(notes: CutNote[]): string[] {
  const by = new Map<string, Set<string>>();
  for (const n of notes) {
    const s = by.get(n.what) ?? new Set();
    by.set(n.what, s);
    if (n.clip) {
      s.add(n.clip);
    }
  }
  return [...by].map(([what, clips]) => {
    const l = [...clips];
    return l.length
      ? `${what}: ${l.slice(0, 3).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}`
      : what;
  });
}
type Way = 'replace' | 'add' | 'sequence';
function ask(sdk: Mixframe, name: string): Promise<Way | null> {
  const { ui } = sdk;
  const several = ui.hasFeature('sequences');
  return new Promise((done) => {
    const pick =
      (v: Way | null) =>
      ({ id }: { id: string }): void => {
        ui.closeDialog(id);
        done(v);
      };
    ui.showDialog({
      type: 'info',
      content: {
        title: `Import ${name}`,
        message: several
          ? 'Open it as a new sequence, replace this one, or add it at the playhead as one nested clip? You can undo any of them.'
          : 'Replace the timeline with it, or add it at the playhead as one nested clip? You can undo either.',
      },
      clickOutsideToClose: false,
      cancel: { label: 'Cancel', onClick: pick(null) },
      actions: [
        { label: 'Add at the playhead', variant: 'regular', onClick: pick('add') },
        {
          label: 'Replace',
          ...(several ? { variant: 'regular' } : { color: 'accent' }),
          onClick: pick('replace'),
        },
        ...(several ? [{ label: 'New sequence', color: 'accent', onClick: pick('sequence') }] : []),
      ],
    } as never);
  });
}
function askRate(sdk: Mixframe, guess: number): Promise<number | null> {
  const { ui } = sdk;
  const all = [
    ...new Set(
      [23.976, 24, 25, 29.97, 30, 50, 59.94, 60].filter(
        (r) => Math.abs(r - guess) < 0.01 || r <= 30 || guess > 30,
      ),
    ),
  ];
  return new Promise((done) =>
    ui.showDialog({
      type: 'info',
      content: {
        title: 'What frame rate is this EDL?',
        message:
          'EDL files don’t record it, and the wrong one moves every cut. Our best guess is highlighted.',
      },
      clickOutsideToClose: false,
      cancel: {
        label: 'Cancel',
        onClick: ({ id }: { id: string }) => {
          ui.closeDialog(id);
          done(null);
        },
      },
      actions: all.map((r) => ({
        label: String(r),
        ...(Math.abs(r - guess) < 0.01 ? { color: 'accent' } : { variant: 'regular' }),
        onClick: ({ id }: { id: string }) => {
          ui.closeDialog(id);
          done(r);
        },
      })),
    } as never),
  );
}
export async function importTimeline(
  sdk: Mixframe,
  file: File,
  files: File[] = [],
): Promise<ImportResult | null> {
  const { ui, engine, edits: E } = sdk;
  const page = E.page();
  const empty =
    page === null || !engine.block.getChildren(page).some((t) => engine.block.getChildren(t).length);
  const mode = empty ? 'replace' : await ask(sdk, file.name);
  if (!mode) {
    return null;
  }
  const scene = engine.scene.get();
  const frameRate = /\.edl$/i.test(file.name)
    ? await askRate(
        sdk,
        guessRate(
          await file.text(),
          scene === null ? 24 : Math.round(engine.block.getFloat(scene, 'scene/frameRate') * 1000) / 1000,
        ).fps,
      )
    : undefined;
  if (frameRate === null) {
    return null;
  }
  const note = ui.showNotification({ type: 'loading', message: `Importing ${file.name}` });
  let r: ImportResult;
  try {
    engine.editor.addUndoStep();
    r = await E.interchange.importTimeline(file, { mode, files, frameRate });
    engine.editor.addUndoStep();
  } finally {
    ui.dismissNotification(note);
  }
  ui.setGlobalStateValue('nle.handoff.import', grouped(r.notes));
  if (r.offline.length || r.notes.length) {
    ui.openPanel('nle.panel.media', { position: 'left', payload: { title: 'Manage media' } });
  }
  ui.showNotification(
    r.offline.length
      ? { type: 'warning', message: `${file.name} is in. ${many(r.offline.length, 'file')} still to locate` }
      : { type: 'success', message: `${file.name} is in` },
  );
  return r;
}
async function locate(sdk: Mixframe, files: File[], only?: string): Promise<void> {
  if (!files.length) {
    return;
  }
  const { ui } = sdk;
  const note = ui.showNotification({ type: 'loading', message: 'Matching files' });
  try {
    const r = await sdk.edits.interchange.locate(files, only);
    sdk.engine.editor.addUndoStep();
    ui.dismissNotification(note);
    for (const message of r.notes) {
      ui.showNotification({ type: 'warning', message });
    }
    ui.showNotification(
      r.found
        ? {
            type: 'success',
            message: `${many(r.found, 'file')} connected${r.missing.length ? `, ${r.missing.length} still offline` : ''}`,
          }
        : {
            type: 'warning',
            message:
              'None of those files has the right name. Use Locate on a file to connect it to any other',
          },
    );
  } catch (e) {
    ui.dismissNotification(note);
    report(sdk, e);
  }
}
function pickFolder(): Promise<File[]> {
  return new Promise((ok) => {
    const i = Object.assign(document.createElement('input'), {
      type: 'file',
      multiple: true,
      webkitdirectory: true,
    });
    i.onchange = () => ok([...(i.files ?? [])]);
    i.oncancel = () => ok([]);
    i.click();
  });
}

export function installHandoff(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const { interchange: X } = E;
  const open = (id: string, title: string) => (): void =>
    ui.openPanel(id, { position: 'left', payload: { title } });
  sdk.actions.register('timeline.pick', async () => {
    const all = await sdk.utils.pickFiles(`${TIMELINE_FILES.join(',')},video/*,audio/*,image/*`);
    const main = all.find((f) => TIMELINE_FILES.some((x) => f.name.toLowerCase().endsWith(x)));
    if (main) {
      await importTimeline(
        sdk,
        main,
        all.filter((f) => f !== main),
      );
    } else if (all.length) {
      throw new Error('Pick an OTIO, XML or EDL file. You can pick its media along with it');
    }
  });
  sdk.actions.register('timeline.handoff', open('nle.panel.handoff', 'Export timeline'));
  sdk.actions.register('media.panel', open('nle.panel.media', 'Manage media'));

  ui.registerPanel('nle.panel.handoff', ({ builder: b, state }) => {
    const format = state<TimelineFormat>('format', 'otio');
    const media = state<'all' | 'used' | 'none'>('media', 'all');
    const handles = state('handles', 24);
    const folder = state('folder', '');
    const notes = state<string[] | null>('notes', null);
    const scene = engine.scene.get();
    b.Section('what', {
      title: 'Timeline',
      children: () => {
        b.Select('format', {
          inputLabel: 'Format',
          value: format.value,
          setValue: (v) => {
            format.setValue(v as TimelineFormat);
            notes.setValue(null);
          },
          values: FORMATS,
        });
        b.Text('about', {
          content: {
            otio: 'The most complete choice for current Premiere (25.6 on) and Resolve.',
            xml: 'Carries sound levels, opacity, position and titles as well. Also opens in older versions.',
            edl: 'Cuts and dissolves only, one file for each video track. For color grading, conforming and older systems.',
          }[format.value],
        });
      },
    });
    b.Section('files', {
      title: 'Media',
      children: () => {
        b.Select('media', {
          inputLabel: 'Include',
          value: media.value,
          setValue: (v) => media.setValue(v as 'all'),
          values: [
            { id: 'all', label: 'Whole original files' },
            { id: 'used', label: 'Only the parts used' },
            { id: 'none', label: 'No media' },
          ],
        });
        if (media.value === 'used') {
          b.NumberInput('handles', {
            inputLabel: 'Handles',
            value: handles.value,
            setValue: handles.setValue,
            min: 0,
            max: 1000,
            step: 1,
            unit: 'frames',
          });
        }
        b.TextInput('folder', {
          inputLabel: 'Folder on the other computer',
          inputLabelPosition: 'top',
          placeholder: 'Optional, such as /Volumes/Raid/Film',
          value: folder.value,
          setValue: folder.setValue,
        });
        b.Text('hint', {
          content: folder.value
            ? 'Clips will look for their files in that folder.'
            : media.value === 'used'
              ? 'You get one zip with short copies of each shot, plus the handles on both ends. Nothing is encoded again, so quality and timecode stay the same. Shots can run a little longer, because a copy has to start on a full picture.'
              : media.value === 'all'
                ? 'You get one zip. Unpack it, open the timeline, and point the editor at the media folder if it asks.'
                : 'The other editor will ask where the files are. It finds them by name.',
        });
      },
    });
    b.Button('go', {
      label: 'Export timeline',
      color: 'accent',
      isDisabled: scene === null,
      onClick: async () => {
        const abort = new AbortController();
        const dialog = sdk.utils.showLoadingDialog({
          title: 'Exporting the timeline',
          message: media.value !== 'none' ? 'Collecting the media.' : '',
          onAbort: () => abort.abort(),
        });
        try {
          const r = await X.exportTimeline({
            name: sdk.project.store ? sdk.project.state.name : undefined,
            format: format.value,
            media: media.value === 'none' ? false : media.value === 'used' ? 'used' : true,
            handles: handles.value / (scene === null ? 30 : engine.block.getFloat(scene, 'scene/frameRate')),
            folder: folder.value,
            signal: abort.signal,
            progress: (value, max) => dialog.updateProgress({ value, max }),
          });
          abort.signal.throwIfAborted();
          notes.setValue(grouped(r.notes));
          await sdk.utils.downloadFile(r.file, r.file.type, r.file.name);
        } finally {
          dialog.close();
        }
      },
    });
    const list = notes.value;
    if (list) {
      b.Section('notes', {
        title: list.length ? 'What changed on the way' : 'Everything carried over',
        children: () => list.forEach((n, i) => b.Text(`n${i}`, { content: n })),
      });
    }
  });

  let busy = false;
  const checked = new Set<string>();
  const check = async (): Promise<void> => {
    if (busy) {
      return;
    }
    busy = true;
    try {
      await X.media.check();
    } finally {
      busy = false;
      sdk.invalidate();
    }
  };
  ui.registerPanel('nle.panel.media', ({ builder: b }) => {
    const list = X.media.list();
    const lost = list.filter((e) => e.offline);
    const told = ui.getGlobalStateValue<string[]>('nle.handoff.import', []);
    const fps =
      engine.scene.get() === null ? 30 : engine.block.getFloat(engine.scene.get()!, 'scene/frameRate');
    if (list.some((e) => !e.read && !e.offline && !checked.has(e.uri))) {
      for (const e of list) {
        checked.add(e.uri);
      }
      void check();
    }
    if (told.length) {
      b.Section('import', {
        title: 'From the import',
        children: () => {
          told.forEach((n, i) => b.Text(`t${i}`, { content: n }));
          b.Button('ok', {
            label: 'Clear',
            variant: 'plain',
            onClick: () => ui.setGlobalStateValue('nle.handoff.import', []),
          });
        },
      });
    }
    if (lost.length) {
      b.Section('lost', {
        title: `${many(lost.length, 'file')} offline`,
        children: () => {
          b.Text('why', {
            content:
              'Pick the files, or the folder they are in. They connect by name, and every cut stays as it is.',
          });
          b.Button('pick', {
            label: 'Choose files…',
            icon: 'upload',
            color: 'accent',
            onClick: async () => locate(sdk, await sdk.utils.pickFiles('video/*,audio/*,image/*')),
          });
          b.Button('folder', {
            label: 'Choose a folder…',
            icon: 'media',
            onClick: async () => locate(sdk, await pickFolder()),
          });
        },
      });
    }
    if (!list.length) {
      b.Text('none', { content: 'The timeline doesn’t use any files yet.' });
    }
    const one = (e: MediaEntry): void => {
      const r = X.media.rate(e) ?? rateOf(fps);
      const parts = [
        e.width ? `${e.width} × ${e.height}` : '',
        e.kind !== 'image' && e.duration ? `${Math.round(e.duration * 10) / 10} s` : '',
        e.kind === 'video' && e.fps ? `${Math.round(e.fps * 100) / 100} fps` : '',
        many(e.clips.length, 'clip'),
      ].filter(Boolean);
      b.Section(e.uri, {
        title: e.name,
        collapsed: !e.offline,
        ...(e.offline ? { suffix: { icon: 'warning', tooltip: 'Offline' } } : {}),
        children: () => {
          b.Text('facts', { content: parts.join(' · ') });
          // Until the file is found, its real timecode isn't known.
          if (e.kind !== 'image' && !e.offline) {
            b.TextInput('start', {
              inputLabel: 'Starts at',
              value: toTimecode(Math.round((e.start ?? 0) * r.fps), r),
              setValue: (v) => {
                try {
                  X.media.note(e.uri, { start: fromTimecode(v, r) / r.fps });
                } catch {
                  /* Still typing. */
                }
              },
            });
            b.TextInput('reel', {
              inputLabel: 'Reel',
              placeholder: 'None',
              value: e.reel ?? '',
              setValue: (v) => {
                X.media.note(e.uri, { reel: v });
              },
            });
          }
          b.Button('show', {
            label: 'Select its clips',
            variant: 'plain',
            onClick: () => engine.store.select(e.clips),
          });
          b.Button('swap', {
            label: e.offline ? 'Locate…' : 'Replace with another file…',
            icon: 'replace',
            onClick: async () => locate(sdk, await sdk.utils.pickFiles(`${e.kind}/*`, false), e.uri),
          });
        },
      });
    };
    [...lost, ...list.filter((e) => !e.offline)].forEach(one);
  });
}
