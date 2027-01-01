import { form } from '../../editor/components/schema-form';
import type { Mixframe } from '../../editor/sdk';

export function customizePanels(sdk: Mixframe): void {
  const { ui } = sdk;

  ui.registerPanel('nle.panel.plugins', ({ builder: b }) => {
    for (const [name, s] of sdk.pluginSettings) {
      b.Section(name, {
        title: name,
        children: () =>
          form(b, sdk, name, s.schema, {
            get: () => s.values,
            set: (v) => {
              for (const k of new Set([...Object.keys(s.values), ...Object.keys(v)])) {
                if (v[k] !== s.values[k]) {
                  s.set(k, v[k]);
                }
              }
            },
          }),
      });
    }
  });
}
