import { report, type Builder } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';

export function projectsPanels(sdk: Mixframe): void {
  const { ui, generator, project } = sdk;
  // --- projects ---
  const WORDS: Record<string, string> = {
    saved: 'Saved',
    unsaved: 'Edited',
    saving: 'Saving…',
    failed: 'Not saved',
    conflict: 'Newer version exists',
  };
  const choose = (): void => {
    const pickOne =
      (keep: 'mine' | 'theirs') =>
      async ({ id }: { id: string }): Promise<void> => {
        ui.closeDialog(id);
        try {
          await project.resolve(keep);
        } catch (e) {
          report(sdk, e);
        }
      };
    ui.showDialog({
      type: 'warning',
      content: {
        title: 'A newer version was saved',
        message:
          'This project changed somewhere else since you opened it. Keeping yours replaces that version.',
      },
      clickOutsideToClose: true,
      cancel: { label: 'Use the newer one', onClick: pickOne('theirs') },
      actions: { label: 'Keep mine', onClick: pickOne('mine') },
    });
  };
  /** A list that loads when its panel opens. */
  const loaded = <T>(
    id: string,
    load: () => Promise<T[]>,
    draw: (b: Builder, items: T[]) => void,
    empty: string,
  ): void =>
    ui.registerPanel(id, ({ builder: b, state }) => {
      const items = state<T[] | null>('items', null);
      const asked = state('asked', { yes: false });
      if (!asked.value.yes) {
        asked.value.yes = true;
        void load().then(items.setValue, (e) => {
          items.setValue([]);
          report(sdk, e);
        });
      }
      if (!items.value) {
        b.Spinner('wait', { label: 'Loading' });
      } else if (!items.value.length) {
        b.Text('none', { content: empty });
      } else {
        draw(b, items.value);
      }
    });

  ui.registerComponent('nle.status.navigationBar', ({ builder: b }) => {
    const { status, message, id } = project.state;
    if (!project.store || status === 'none' || (id === null && status === 'saved' && sdk.home.active)) {
      return;
    }
    b.Button('status', {
      label: id === null ? 'Not saved yet' : WORDS[status]!,
      tooltip: message || (status === 'conflict' ? 'Choose which version to keep' : 'Save now'),
      variant: 'plain',
      ...(status === 'failed' || status === 'conflict' ? { color: 'danger' as const, icon: 'warning' } : {}),
      onClick: () => (status === 'conflict' ? choose() : project.save(true)),
    });
  });
  ui.registerComponent('nle.people.navigationBar', ({ builder: b }) => {
    for (const p of project.state.people.slice(0, 5)) {
      b.Element(`person.${p.id}`, {
        mount: (el) => {
          const s = document.createElement('span');
          s.className = 'person';
          s.title = p.name;
          s.style.background = p.color ?? '#6f8cff';
          if (p.avatarUri) {
            s.append(Object.assign(new Image(), { src: p.avatarUri, alt: p.name }));
          } else {
            s.textContent = p.name.trim().slice(0, 1).toUpperCase();
          }
          el.append(s);
        },
      });
    }
  });
  project.events = {
    conflict: choose,
    error: (e) => ui.showNotification({ type: 'warning', message: e.message }),
    opened: () => {
      generator.resume();
      sdk.invalidate();
    },
    recovered: (draft, restore) =>
      void ui.showNotification({
        type: 'info',
        duration: 'infinite',
        message: `Unsaved changes from ${new Date(draft.at).toLocaleString()} were found`,
        action: {
          label: 'Restore',
          onClick: async ({ id }) => {
            ui.dismissNotification(id);
            try {
              await restore();
            } catch (e) {
              report(sdk, e);
            }
          },
        },
      }),
  };
  loaded(
    'nle.panel.projects',
    () => project.list(),
    (b, items) => {
      for (const p of items) {
        b.Button(p.id, {
          label: p.name,
          icon: 'media',
          variant: 'plain',
          labelAlignment: 'left',
          isActive: p.id === project.state.id,
          tooltip: p.updatedAt ? new Date(p.updatedAt).toLocaleString() : undefined,
          onClick: async () => {
            await project.open(p.id);
            ui.closePanel('nle.panel.projects');
          },
        });
      }
    },
    'Projects you save will be listed here.',
  );
  loaded(
    'nle.panel.versions',
    () => project.versions(),
    (b, items) => {
      for (const v of items) {
        b.Button(v.id, {
          label: v.label ?? new Date(v.createdAt).toLocaleString(),
          icon: 'undo',
          variant: 'plain',
          labelAlignment: 'left',
          onClick: async () => {
            await project.restore(v.id);
            ui.showNotification({
              type: 'success',
              message: 'That version is back. Undo returns to where you were.',
            });
          },
        });
      }
    },
    'There are no earlier versions yet.',
  );
  sdk.actions.register('project.home', () => sdk.home.leave());
  sdk.actions.register('project.new', async () => {
    if (sdk.home.active) {
      void sdk.actions.run('project.setup');
      return;
    }
    if (project.unsaved && project.state.id === null) {
      await new Promise<void>((ok, no) =>
        ui.showDialog({
          type: 'warning',
          content: { title: 'Start a new project?', message: 'The current one has not been saved.' },
          cancel: {
            label: 'Cancel',
            onClick: ({ id }) => {
              ui.closeDialog(id);
              no(new DOMException('', 'AbortError'));
            },
          },
          actions: {
            label: 'Start new',
            onClick: ({ id }) => {
              ui.closeDialog(id);
              ok();
            },
          },
        }),
      );
    } else if (project.unsaved) {
      await project.save();
    }
    await sdk.actions.run('scene.create');
    project.begin();
  });
}
