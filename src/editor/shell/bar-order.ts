import { computed } from 'vue';
import type { OrderComponent } from '../api/types';
import type { Mixframe } from '../sdk';

const isLine = (c?: OrderComponent): boolean => c?.id === 'ly.img.separator';
const isGap = (c?: OrderComponent): boolean => !c || c.id === 'ly.img.spacer';

/** What a bar shows right now, without separators that no longer separate anything. */
export function useBarOrder(sdk: Mixframe): (area: string) => OrderComponent[] {
  const { ui } = sdk;
  const editMode = computed(() => {
    sdk.watchDocument();
    return sdk.engine.editor.getEditMode();
  });
  return (area) => {
    void ui.model.orders;
    return ui
      .getComponentOrder({ in: area as never, at: '', when: { editMode: editMode.value } })
      .filter((c) => ui.shows(c.id, c.key))
      .filter((c, i, all) => !isLine(c) || !(isGap(all[i - 1]) || isGap(all[i + 1]) || isLine(all[i - 1])));
  };
}
