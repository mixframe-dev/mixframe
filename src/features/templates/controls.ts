import type { Mixframe } from '../../editor/sdk';
import Batch from './Batch.vue';
import Fill from './FillTemplate.vue';

export function templatesControls(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;

  ui.registerPanel('nle.panel.batch', ({ builder: b }) => b.View('batch', { component: Batch }));
  ui.registerPanel('nle.panel.template', ({ builder: b }) => b.View('fill', { component: Fill }));
  ui.registerComponent('nle.template.dock', ({ builder: b }) => {
    const user = engine.editor.getRole() !== 'Creator';
    if (
      user
        ? !E.templates.active && !engine.variable.findAllKeys().length
        : !ui.hasFeature('templateTools') || !E.templates.active
    ) {
      return;
    }
    const open = ui.isPanelOpen('nle.panel.template');
    const title = user ? 'Your details' : 'Template';
    b.Button('template', {
      icon: 'form',
      label: user ? 'Fill in' : 'Fill in',
      tooltip: title,
      variant: 'plain',
      isActive: open,
      onClick: () =>
        open
          ? ui.closePanel('nle.panel.template')
          : ui.openPanel('nle.panel.template', { position: 'left', payload: { title } }),
    });
  });
}
