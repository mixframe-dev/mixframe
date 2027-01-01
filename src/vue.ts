import {
  Teleport,
  defineComponent,
  h,
  markRaw,
  mergeProps,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowReactive,
  toRaw,
  watch,
  type PropType,
} from 'vue';
import type { Mixframe } from './editor/sdk';
import { VideoEditor } from './products/video';
import type { Suite, SuiteConfiguration } from './products/suite';
import { type ThemeSetting } from './editor/theme/theme';
import { type Configuration, type SlotContext } from './editor/api/types';

/**
 * The editor as a Vue component. Named slots replace the matching part of the interface and receive
 * `{ engine, editor, data }`; use `name:before` and `name:after` to add beside it. Slot content stays
 * in your own app, so its styles, components and `inject` all work.
 */
export const Editor = defineComponent({
  name: 'Editor',
  inheritAttrs: false,
  props: {
    /** A name or an object with colors, font and sizes. Follows changes. */
    theme: { type: [String, Object, Function] as PropType<ThemeSetting>, default: undefined },
    config: { type: Object as PropType<Configuration>, default: () => ({}) },
  },
  emits: { ready: (_editor: Mixframe) => true, error: (_error: unknown) => true },
  setup(props, { slots, attrs, emit, expose }) {
    const host = ref<HTMLDivElement>();
    const editor = ref<Mixframe | null>(null);
    interface Place {
      key: number;
      element: HTMLElement;
      context: SlotContext;
    }
    const places = shallowReactive(new Map<number, Place>());
    let serial = 0;
    let gone = false;
    onMounted(async () => {
      try {
        const own = Object.fromEntries(
          Object.keys(slots)
            .filter((name) => name !== 'default')
            .map((name) => [
              name,
              {
                mount: (element: HTMLDivElement, context: SlotContext) => {
                  const key = ++serial;
                  places.set(key, { key, element, context });
                  return {
                    update: (next: SlotContext) => void places.set(key, { key, element, context: next }),
                    destroy: () => void places.delete(key),
                  };
                },
              },
            ]),
        );
        const sdk = await VideoEditor.create(host.value!, {
          ...props.config,
          ...(props.theme !== undefined ? { theme: props.theme } : {}),
          slots: { ...props.config.slots, ...own },
        });
        if (gone) {
          sdk.dispose();
          return;
        }
        editor.value = markRaw(sdk) as never;
        emit('ready', sdk);
      } catch (e) {
        emit('error', e);
      }
    });
    watch(
      () => props.theme,
      (v) => {
        if (v !== undefined && editor.value) {
          (editor.value as unknown as Mixframe).ui.setTheme(toRaw(v) as ThemeSetting);
        }
      },
      { deep: true },
    );
    onBeforeUnmount(() => {
      gone = true;
      editor.value?.dispose();
    });
    expose({ editor });
    return () => [
      h('div', mergeProps({ style: 'width:100%;height:100%' }, attrs, { ref: host })),
      ...[...places.values()].map((p) =>
        h(
          Teleport as never,
          { to: p.element, key: p.key },
          {
            default: () =>
              slots[p.context.name]?.({
                engine: p.context.engine,
                editor: p.context.editor,
                data: p.context.data,
              }),
          },
        ),
      ),
    ];
  },
});
/** Several editors with a page in front to choose from: `<MixframeSuite :use="['video', 'image']" />`. */
export const MixframeSuite = defineComponent({
  name: 'MixframeSuite',
  props: {
    use: { type: Array as PropType<SuiteConfiguration['use']>, required: true },
    config: { type: Object as PropType<Omit<SuiteConfiguration, 'use'>>, default: () => ({}) },
  },
  emits: { ready: (_suite: Suite) => true, error: (_error: unknown) => true },
  setup(props, { emit, expose }) {
    const host = ref<HTMLDivElement>();
    let suite: Suite | null = null;
    let gone = false;
    onMounted(async () => {
      try {
        const { Suite } = await import('./products/suite');
        const made = await Suite.create(host.value!, { ...props.config, use: props.use });
        if (gone) {
          made.dispose();
          return;
        }
        suite = made;
        emit('ready', made);
      } catch (e) {
        emit('error', e);
      }
    });
    onBeforeUnmount(() => {
      gone = true;
      suite?.dispose();
    });
    expose({ suite: () => suite });
    return () => h('div', { ref: host, style: 'width:100%;height:100%' });
  },
});
export default Editor;
