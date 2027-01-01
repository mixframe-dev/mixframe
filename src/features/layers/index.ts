import type { EditorFeature } from '../../editor/feature';
import { propertyControl } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { shortcutKit } from '../../editor/kits/shortcut-kit';
import { propertiesOf } from '../../scene/document/schema';
import LayersPanel from './LayersPanel.vue';
import styles from './styles.css?inline';

const atRight = ({ ui }: Mixframe): boolean => ui.hasFeature('layers') && ui.level > 0 && !ui.model.phone;
const isOpen = ({ ui }: Mixframe): boolean => !ui.getGlobalStateValue('layers.closed', false);
const toggle = (sdk: Mixframe): void => sdk.ui.setGlobalStateValue('layers.closed', isOpen(sdk));

/** Everything on the page, front to back. */
export const layersFeature: EditorFeature = {
  id: 'layers',
  styles,
  regions: {
    'right-column': {
      component: LayersPanel,
      props: (sdk) => (atRight(sdk) && isOpen(sdk) ? { column: true } : null),
      tab: { id: 'layers', label: 'Layers', icon: 'layer', fits: atRight, isOpen, toggle },
    },
    'under-inspector': {
      component: LayersPanel,
      props: ({ ui }) => (ui.hasFeature('layers') && ui.model.phone ? {} : null),
    },
  },
  setup(sdk) {
    const { ui, engine } = sdk;
    const { on, some } = shortcutKit(sdk);
    const change = (what: 'visible' | 'locked') => async (): Promise<void> => {
      const { block } = engine;
      const ids = block.findAllSelected();
      const now = what === 'visible' ? block.isVisible(ids[0]!) : block.isTransformLocked(ids[0]!);
      for (const layer of ids) {
        await sdk.commands.run('layer.set', { layer, [what]: !now });
      }
    };
    ui.registerComponent('layers.effect', ({ builder: b, payload }) => {
      const { effect } = payload as { effect: number };
      if (!engine.block.isValid(effect)) {
        return;
      }
      for (const k of Object.keys(propertiesOf(engine.block.getType(effect).slice(13)))) {
        if (k !== 'effect/enabled') {
          propertyControl(sdk, b, effect, k);
        }
      }
    });
    sdk.actions.register('layers.toggle', () => {
      if (!ui.model.phone) {
        toggle(sdk);
        return;
      }
      const shut = ui.getGlobalStateValue('layers.folded', false);
      const open = ui.getGlobalStateValue('nle.side', null) === 'design';
      ui.setGlobalStateValue('nle.side', 'design');
      ui.setGlobalStateValue('layers.folded', open && !shut);
    });
    on(
      'layers.toggle',
      () => sdk.actions.run('layers.toggle'),
      () => ui.hasFeature('layers'),
    );
    on('layer.toggle', change('visible'), some);
    on('layer.lock', change('locked'), some);
  },
};
