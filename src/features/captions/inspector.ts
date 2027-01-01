import { inspectorKit } from '../../editor/inspector/inspector-kit';
import type { Mixframe } from '../../editor/sdk';

export function captionsInspector(sdk: Mixframe): void {
  const { ui, edits: E } = sdk;
  const { section } = inspectorKit(sdk);

  section(
    'caption',
    (id) => E.captions.is(id),
    (b, id) =>
      b.Section('caption', {
        title: 'Caption',
        children: () => {
          b.Button('match', {
            label: 'Use this look on all captions',
            icon: 'check',
            about: 'Copies font, colors and place to the whole track',
            onClick: () => E.captions.match(id),
          });
          b.Button('all', {
            label: 'All captions',
            icon: 'captions',
            variant: 'plain',
            onClick: () =>
              ui.openPanel('nle.panel.captions', { position: 'left', payload: { title: 'Captions' } }),
          });
        },
      }),
  );
}
