import { inGenerate } from '../../ai/model-types';
import type { Mixframe } from '../../editor/sdk';
import { featureOfCommand } from '../../editor/state/presets';

/** What the palette offers right now: commands that need no answers, and a way into each model. */
export function paletteItems(sdk: Mixframe): {
  id: string;
  title: string;
  hint: string;
  shortcut?: string;
  enabled: boolean;
  reason?: string;
  run: () => unknown;
}[] {
  const commands = sdk.commands
    .list()
    .filter((c) => !c.hidden && !c.required?.length)
    .map((c) => ({
      id: c.id,
      title: c.title,
      hint: c.category ?? '',
      shortcut: sdk.shortcuts.label(c.id),
      enabled: c.enabled,
      reason: c.reason,
      run: () => sdk.commands.run(c.id),
    }));
  const models = sdk.providers
    .types()
    .filter((t) => inGenerate(t.id) && sdk.providers.allowed(t.id))
    .map((t) => ({
      id: `generate.${t.id}`,
      title: t.label,
      hint: 'generate',
      enabled: true,
      run: () => {
        sdk.ui.setGlobalStateValue('nle.generate.type', t.id);
        sdk.ui.openPanel('nle.panel.generate', { position: 'left', payload: { title: 'Generate' } });
      },
    }));
  return [...models, ...commands].filter((c) => {
    if (sdk.lacks(c.id)) {
      return false;
    }
    const f = featureOfCommand(c.id);
    return f === undefined || sdk.ui.hasFeature(f);
  });
}
