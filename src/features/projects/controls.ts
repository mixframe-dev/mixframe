import { report } from '../../editor/components/builder';
import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';

export function projectsControls(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  let named: ReturnType<typeof setTimeout> | undefined;
  const naming = (): void => {
    clearTimeout(named);
    named = setTimeout(
      () => void sdk.project.rename(sdk.project.state.name).catch((e) => report(sdk, e)),
      900,
    );
  };
  const { button, run } = barKit(sdk);

  ui.registerComponent('ly.img.title.navigationBar', ({ builder: b, payload }) => {
    if (sdk.project.store) {
      b.TextInput('title', {
        fit: true,
        value: sdk.project.state.name,
        placeholder: 'Untitled',
        setValue: (v) => {
          sdk.project.state.name = v;
          naming();
        },
      });
      return;
    }
    const s = engine.scene.get();
    const fixed = (payload?.title as string) ?? sdk.config.ui?.title;
    if (fixed) {
      b.Text('title', { content: fixed });
    } else if (s !== null) {
      b.TextInput('title', {
        fit: true,
        value: B.getName(s),
        placeholder: 'Untitled',
        setValue: (v) => B.setName(s, v),
      });
    }
  });
  button('ly.img.back.navigationBar', () => ({
    icon: 'back',
    tooltip: 'Back',
    onClick: () => sdk.config.callbacks?.onBack?.(),
  }));
  button('ly.img.close.navigationBar', () => ({
    icon: 'close',
    tooltip: 'Close',
    onClick: () => sdk.config.callbacks?.onClose?.(),
  }));
  button('ly.img.saveScene.navigationBar', () => ({
    icon: 'save',
    label: 'Save',
    onClick: run('saveScene'),
  }));
  button('ly.img.shareScene.navigationBar', () => ({ label: 'Share', onClick: run('shareScene') }));
  ui.registerComponent('ly.img.project.navigationBar', ({ builder: b }) =>
    b.Dropdown('project', {
      ...(ui.model.phone ? { icon: 'more', tooltip: 'Project' } : { label: 'Project' }),
      variant: 'plain',
      children: ({ close }) => {
        const item = (id: string, label: string, icon: string, action: string): void =>
          b.Button(id, {
            label,
            icon,
            variant: 'plain',
            labelAlignment: 'left',
            onClick: async () => {
              close();
              await sdk.actions.run(action);
              if (id === 'new' && !E.cuts.tracks().some((t) => E.cuts.clips(t).length)) {
                void sdk.actions.run('project.setup');
              }
            },
          });
        if (sdk.config.suite) {
          item('suite', 'All apps', 'grid', 'suite.home');
        }
        if (sdk.home.active) {
          item('home', 'All projects', 'home', 'project.home');
          item('new', 'New project', 'plus', 'project.new');
          const others = sdk.home.state.shelves.filter(
            (s) => s.place.id !== sdk.home.state.at || !sdk.project.store,
          );
          for (const s of others) {
            b.Button(`copy.${s.place.id}`, {
              label: `Copy to ${s.place.label.charAt(0).toLowerCase()}${s.place.label.slice(1)}`,
              icon: s.place.icon ?? 'save',
              variant: 'plain',
              labelAlignment: 'left',
              onClick: () => {
                close();
                void sdk.home.copyTo(s).catch((e: Error) => {
                  if (e.name !== 'AbortError') {
                    report(sdk, e);
                  }
                });
              },
            });
          }
        } else if (sdk.project.store) {
          item('new', 'New project', 'plus', 'project.new');
          if (sdk.project.store.list) {
            b.Button('projects', {
              label: 'All projects',
              icon: 'media',
              variant: 'plain',
              labelAlignment: 'left',
              onClick: () => {
                close();
                ui.openPanel('nle.panel.projects', { position: 'left', payload: { title: 'Projects' } });
              },
            });
          }
          if (sdk.project.store.versions && sdk.project.state.id) {
            b.Button('versions', {
              label: 'Earlier versions',
              icon: 'undo',
              variant: 'plain',
              labelAlignment: 'left',
              onClick: () => {
                close();
                ui.openPanel('nle.panel.versions', {
                  position: 'left',
                  payload: { title: 'Earlier versions' },
                });
              },
            });
          }
        } else {
          item('new', 'New project', 'plus', 'scene.create');
        }
        item('open', 'Open…', 'upload', 'importScene');
        b.Separator('line');
        item('save', 'Save', 'save', 'saveScene');
        item('archive', 'Save with media inside', 'export', 'exportScene');
        b.Separator('files');
        if (ui.hasFeature('otherEditors')) {
          item('timeline', 'Import a timeline…', 'upload', 'timeline.pick');
        }
        if (ui.hasFeature('mediaFiles')) {
          b.Button('media', {
            label: 'Manage media',
            icon: 'media',
            variant: 'plain',
            labelAlignment: 'left',
            onClick: () => {
              close();
              ui.openPanel('nle.panel.media', { position: 'left', payload: { title: 'Manage media' } });
            },
          });
        }
        if (ui.hasFeature('frameSize')) {
          b.Button('settings', {
            label: ui.hasFeature('sequences')
              ? 'Sequence settings…'
              : engine.runtime.evaluator.still
                ? 'Image size…'
                : 'Project settings…',
            icon: 'adjust',
            variant: 'plain',
            labelAlignment: 'left',
            onClick: () => {
              close();
              void sdk.actions.run('project.settings');
            },
          });
        }
        if (sdk.actions.get('project.colors')) {
          b.Button('colors', {
            label: 'Clip colors…',
            icon: 'wheel',
            variant: 'plain',
            labelAlignment: 'left',
            onClick: () => {
              close();
              void sdk.actions.run('project.colors');
            },
          });
        }
        if (sdk.connections.offered) {
          b.Button('models', {
            label: 'AI models…',
            icon: 'spark',
            variant: 'plain',
            labelAlignment: 'left',
            onClick: () => {
              close();
              sdk.connections.show();
            },
          });
        }
        if (sdk.pluginSettings.size) {
          b.Button('plugins', {
            label: 'Plugin settings',
            icon: 'plugin',
            variant: 'plain',
            labelAlignment: 'left',
            onClick: () => {
              close();
              ui.openPanel('nle.panel.plugins', { position: 'left', payload: { title: 'Plugins' } });
            },
          });
        }
      },
    }),
  );
}
