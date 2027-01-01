import type { ButtonOptions } from '../../editor/components/builder';
import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';
import { PRESETS } from '../../editor/state/presets';
import Features from './FeatureChooser.vue';

export function customizeControls(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  const { run, button } = barKit(sdk);

  button('ly.img.theme.navigationBar', () => ({
    icon: 'theme',
    tooltip: 'Light or dark',
    onClick: () => ui.setTheme(ui.getTheme().startsWith('dark') ? 'light' : 'dark'),
  }));
  ui.registerPanel('nle.panel.features', ({ builder: b }) => b.View('features', { component: Features }));
  /** What is on screen, and how it looks. */
  ui.registerComponent('nle.preset.navigationBar', ({ builder: b }) =>
    b.Dropdown('preset', {
      icon: 'layout',
      label: ui.model.phone ? undefined : 'View',
      tooltip: 'What is on screen, and how it looks',
      variant: 'plain',
      children: ({ close }) => {
        const item = (id: string, o: ButtonOptions & { run: () => void }): void => {
          const { run: go, ...rest } = o;
          b.Button(id, {
            variant: 'plain',
            labelAlignment: 'left',
            ...rest,
            onClick: () => {
              close();
              go();
            },
          });
        };
        if (ui.hasFeature('presetSwitch')) {
          for (const x of PRESETS) {
            item(x.id, {
              label: x.label,
              tooltip: sdk.product.modes?.[x.id] ?? x.about,
              isActive: x.id === ui.getPreset(),
              run: () => sdk.home.level(x.id),
            });
          }
          b.Separator('own');
        }
        if (ui.hasFeature('preview')) {
          item('watch', {
            label: 'Watch full screen',
            icon: 'play',
            shortcut: sdk.shortcuts.label('preview'),
            run: run('preview'),
          });
        }
        if (!ui.model.phone) {
          item('full', {
            label: ui.getGlobalStateValue('nle.panel.full', null)
              ? 'Back to all panels'
              : 'Selected panel at full size',
            icon: 'fit',
            shortcut: sdk.shortcuts.label('panel.full'),
            run: run('panel.full'),
          });
        }
        if (engine.runtime.proxies.size) {
          item('light', {
            label: 'Play light copies',
            tooltip:
              'Quick to play and jump around in. Turn off to see the originals. Exports always use the originals',
            isActive: engine.runtime.usesProxies,
            run: () => {
              engine.runtime.usesProxies = !engine.runtime.usesProxies;
            },
          });
        }
        if (ui.hasFeature('mixer') && !ui.model.phone) {
          item('mixer', {
            label: 'Mixer',
            icon: 'mixer',
            isActive: ui.getGlobalStateValue('nle.mixer', false),
            shortcut: sdk.shortcuts.label('mixer.toggle'),
            run: run('mixer.toggle'),
          });
        }
        if (ui.hasFeature('shortcutEditor') && !ui.model.phone) {
          item('keys', {
            label: 'Keyboard shortcuts…',
            icon: 'keyboard',
            shortcut: sdk.shortcuts.label('keys.open'),
            run: run('keys.open'),
          });
        }
        if (ui.hasFeature('featureChooser')) {
          item('features', {
            label: 'Choose features…',
            icon: 'check',
            run: () =>
              ui.openPanel('nle.panel.features', { position: 'left', payload: { title: 'Features' } }),
          });
        }
        const own = sdk.config.ui?.themes ?? [];
        if (!ui.hasFeature('theme') && !own.length) {
          return;
        }
        b.Separator('looks');
        const list = own.length
          ? own
          : [
              { id: 'dark', label: 'Dark', theme: { mode: 'dark' as const } },
              { id: 'light', label: 'Light', theme: { mode: 'light' as const } },
            ];
        const mode = ui.getTheme().startsWith('light') ? 'light' : 'dark';
        b.Select('look', {
          inputLabel: 'Theme',
          value: own.length
            ? ui.getGlobalStateValue(
                'nle.look',
                own.find((x) => x.theme === sdk.config.theme)?.id ?? own[0]!.id,
              )
            : mode,
          values: list.map(({ id, label }) => ({ id, label })),
          setValue: (v) => {
            const x = list.find((y) => y.id === v)!;
            ui.setGlobalStateValue('nle.look', x.id);
            ui.setTheme(x.theme);
          },
        });
      },
    }),
  );
}
