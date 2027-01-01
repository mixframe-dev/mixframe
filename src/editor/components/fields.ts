/** Text boxes that wait for a whole answer before they change anything. */
import { defineComponent, h, type PropType, ref, watch } from 'vue';
import { InvalidJson } from '../../core/schema/fields';
import type { Mixframe } from '../sdk';
import { Icon } from './builder';

const quiet = (e: KeyboardEvent): void => {
  e.stopPropagation();
  if (e.key === 'Escape') {
    (e.target as HTMLElement).blur();
  }
};
/** Any value, typed as JSON. What was typed stays as typed, valid or not. */
export const JsonField = defineComponent({
  props: {
    sdk: { type: Object as PropType<Mixframe>, required: true },
    id: { type: String, required: true },
    label: { type: String, required: true },
    hint: String,
    value: { type: null as unknown as PropType<unknown> },
    suffix: Object as PropType<any>,
    onChange: { type: Function as PropType<(v: unknown) => void>, required: true },
  },
  setup(props) {
    const print = (v: unknown): string =>
      v === undefined ? '' : v instanceof InvalidJson ? v.text : JSON.stringify(v, null, 2);
    const text = ref(print(props.value));
    let last: unknown = props.value;
    watch(
      () => props.value,
      (v) => {
        if (v !== last && JSON.stringify(v) !== JSON.stringify(last)) {
          last = v;
          text.value = print(v);
        }
      },
    );
    const type = (s: string): void => {
      text.value = s;
      if (!s.trim()) {
        last = undefined;
      } else {
        try {
          last = JSON.parse(s);
        } catch {
          last = new InvalidJson(s);
        }
      }
      props.onChange(last);
    };
    return () =>
      h('div', { class: 'field top json', 'data-id': props.id }, [
        h('label', props.sdk.i18n.translate(props.label)),
        h(
          'div',
          { class: 'control' },
          h('textarea', {
            rows: 4,
            value: text.value,
            spellcheck: false,
            placeholder: '{ }',
            'aria-label': props.label,
            'aria-invalid': props.value instanceof InvalidJson,
            onInput: (e: Event) => type((e.target as HTMLTextAreaElement).value),
            onKeydown: quiet,
          }),
        ),
        h(
          'p',
          { class: 'note' },
          props.sdk.i18n.translate(
            props.value instanceof InvalidJson
              ? 'This isn’t valid JSON yet'
              : (props.hint ?? 'Written as JSON'),
          ),
        ),
        props.suffix
          ? h(
              'button',
              {
                type: 'button',
                class: 'button plain bare',
                title: props.suffix.tooltip,
                'aria-label': props.suffix.tooltip,
                disabled: props.suffix.isDisabled,
                onClick: props.suffix.onClick,
              },
              h(Icon, { name: props.suffix.icon, sdk: props.sdk }),
            )
          : null,
      ]);
  },
});
/** The name of an entry. It changes when you leave the box, and not to a name that is taken. */
export const KeyField = defineComponent({
  props: {
    sdk: { type: Object as PropType<Mixframe>, required: true },
    label: { type: String, required: true },
    value: { type: String, required: true },
    taken: { type: Function as PropType<(v: string) => boolean>, required: true },
    onChange: { type: Function as PropType<(v: string) => void>, required: true },
  },
  setup(props) {
    const done = (e: Event): void => {
      const box = e.target as HTMLInputElement;
      const v = box.value.trim();
      if (!v || v === props.value || props.taken(v)) {
        box.value = props.value;
      } else {
        props.onChange(v);
      }
    };
    return () =>
      h('div', { class: 'field side' }, [
        h('label', props.sdk.i18n.translate(props.label)),
        h(
          'div',
          { class: 'control' },
          h('input', {
            type: 'text',
            value: props.value,
            'aria-label': props.label,
            onChange: done,
            onKeydown: (e: KeyboardEvent) => {
              quiet(e);
              if (e.key === 'Enter') {
                (e.target as HTMLElement).blur();
              }
            },
          }),
        ),
      ]);
  },
});
