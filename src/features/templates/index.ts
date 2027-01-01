import type { EditorFeature } from '../../editor/feature';
import { isTemplate } from '../../scene/document/locks';
import { stockTemplates } from './library';
import { templatesControls } from './controls';
import { templatesInspector } from './inspector';
import styles from './styles.css?inline';

/** Templates: filling them in, making them and rendering many. */
export const templatesFeature: EditorFeature = {
  id: 'templates',
  styles,
  stock: stockTemplates,
  setup(sdk) {
    templatesControls(sdk);
    templatesInspector(sdk);
    sdk.ui.addAssetLibraryEntry({
      id: 'ly.img.template',
      sourceIds: () => [...(sdk.ui.hasFeature('components') ? ['nle.reusable'] : []), 'ly.img.template'],
      title: ({ sourceId }) => (sourceId === 'nle.reusable' ? 'Your reusable clips' : 'Templates'),
      icon: 'template',
      gridColumns: 2,
      canRemove: (s) => s === 'nle.reusable',
    });
    // Whoever fills in a template starts at the form.
    const greet = (): void => {
      if (
        sdk.engine.editor.getRole() === 'Creator' ||
        !isTemplate(sdk.engine.store.state) ||
        sdk.ui.isPanelOpen('nle.panel.template')
      ) {
        return;
      }
      for (const id of ['ly.img.panel.assetLibrary', 'nle.panel.captions']) {
        sdk.ui.closePanel(id);
      }
      if (!sdk.ui.model.phone) {
        sdk.ui.openPanel('nle.panel.template', { position: 'left', payload: { title: 'Your details' } });
      }
    };
    const off = [sdk.engine.store.on('active', greet), sdk.engine.editor.onRoleChanged(greet)];
    greet();
    return () => off.forEach((stop) => stop());
  },
};
