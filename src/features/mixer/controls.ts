import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';
import Mixer from './MixerPanel.vue';
import Voice from './Voiceover.vue';

export function mixerControls(sdk: Mixframe): void {
  const { ui } = sdk;
  const { button, run } = barKit(sdk);

  ui.registerPanel('nle.panel.mixer', ({ builder: b, payload }) =>
    b.View('mixer', { component: Mixer, props: { track: payload?.track } }),
  );
  button('nle.timeline.mixer', () => ({
    icon: 'mixer',
    tooltip: 'Mixer',
    about: 'A fader and a level meter for every track',
    shortcut: sdk.shortcuts.label('mixer.toggle'),
    isActive: ui.getGlobalStateValue('nle.mixer', false),
    onClick: run('mixer.toggle'),
  }));
  ui.registerPanel('nle.panel.voiceover', ({ builder: b }) => b.View('voiceover', { component: Voice }));
  button('ly.img.video.voiceover', () => ({
    icon: 'mic',
    tooltip: 'Record a voiceover',
    about: 'Speak while the film plays; the take lands on a track of its own',
    isActive: ui.isPanelOpen('nle.panel.voiceover'),
    onClick: () =>
      ui.isPanelOpen('nle.panel.voiceover')
        ? ui.closePanel('nle.panel.voiceover')
        : ui.openPanel('nle.panel.voiceover', { position: 'left', payload: { title: 'Voiceover' } }),
  }));
}
