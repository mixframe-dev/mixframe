import { CommandError } from '../../core/commands';
import { type Sortable, sortable } from './reorder';
import { EngineError } from '../../core/errors';
/**
 * The builder: panels and bars describe controls, this draws them. A finished edit (a click, a
 * released slider, a committed field) becomes one undo step on its own.
 */
import {
  computed,
  defineComponent,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  Teleport,
  Transition,
  watch,
  type PropType,
  type VNode,
} from 'vue';
import { type Color } from '../../scene/document/types';
import type { Mixframe } from '../sdk';
import type {
  AssetLibraryEntry,
  BuilderRenderFunction,
  OrderComponent,
  RenderContext,
  SlotContent,
  SlotContext,
} from '../api/types';
import type { CompleteAssetResult } from '../../scene/api/asset';

type Label = string | string[];
export interface ButtonOptions {
  label?: Label;
  inputLabel?: Label;
  inputLabelPosition?: 'top' | 'left';
  tooltip?: Label;
  onClick?: () => unknown;
  variant?: 'regular' | 'plain';
  color?: 'accent' | 'danger';
  size?: 'normal' | 'large';
  icon?: string;
  trailingIcon?: string;
  isActive?: boolean;
  /** Only visible while its row is in use. */
  quiet?: boolean;
  /** A sentence on what it does, for the tooltip. */
  about?: Label;
  isSelected?: boolean;
  isDisabled?: boolean;
  isLoading?: boolean;
  loadingProgress?: number;
  labelAlignment?: 'left' | 'center';
  suffix?: Partial<ButtonOptions>;
  shortcut?: string;
}
export interface InputOptions<T> {
  inputLabel?: Label;
  inputLabelPosition?: 'top' | 'left' | 'right';
  value: T;
  setValue: (value: T) => void;
  isDisabled?: boolean;
  suffix?: Partial<ButtonOptions>;
}
export type Children = (() => void) | (string | OrderComponent)[];
export interface SelectValue {
  id: string;
  label: Label;
  icon?: string;
  /** Values that share a group are listed under it. */
  group?: string;
}
export interface Builder {
  Button(id: string, o: ButtonOptions): void;
  ButtonGroup(
    id: string,
    o: {
      inputLabel?: Label;
      inputLabelPosition?: 'top' | 'left';
      children?: () => void;
      suffix?: Partial<ButtonOptions>;
    },
  ): void;
  Checkbox(id: string, o: InputOptions<boolean> & { icon?: string }): void;
  Dropdown(
    id: string,
    o: Omit<ButtonOptions, 'onClick'> & {
      children?: ((c: { close: () => void }) => void) | (string | OrderComponent)[];
      showIndicator?: boolean;
    },
  ): void;
  MediaPreview(
    id: string,
    o: {
      size?: 'small' | 'medium' | 'square';
      preview?: { type: 'image'; uri: string } | { type: 'color'; color: Color };
      action?: ButtonOptions;
    },
  ): void;
  Section(
    id: string,
    o: {
      title?: string;
      children?: Children;
      scrollable?: boolean;
      collapsed?: boolean;
      suffix?: Partial<ButtonOptions>;
      /** Lets people drag it to another place among sections of the same list. */
      sortable?: Sortable;
    },
  ): void;
  Separator(id: string): void;
  Spinner(id: string, o?: { label?: Label }): void;
  Tabs(
    id: string,
    o: {
      tabs: {
        id: string;
        label?: Label;
        icon?: string;
        tooltip?: Label;
        isDisabled?: boolean;
        children?: Children;
      }[];
      value: string;
      setValue: (v: string) => void;
      inputLabel?: Label;
    },
  ): void;
  TextArea(id: string, o: InputOptions<string> & { placeholder?: string }): void;
  TextInput(
    id: string,
    o: InputOptions<string> & { placeholder?: string } & { /** As wide as its text. */ fit?: boolean },
  ): void;
  NumberInput(
    id: string,
    o: InputOptions<number> & { min?: number; max?: number; step?: number; unit?: string },
  ): void;
  ColorInput(id: string, o: InputOptions<Color> & { label?: Label }): void;
  Slider(
    id: string,
    o: InputOptions<number> & { min: number; max: number; step?: number; centered?: boolean },
  ): void;
  Library(
    id: string,
    o: {
      entries: (AssetLibraryEntry | string)[];
      onSelect?: (a: CompleteAssetResult) => Promise<void>;
      searchable?: boolean;
    },
  ): void;
  Heading(id: string, o: { content: string }): void;
  Text(id: string, o: { content: string; align?: 'left' | 'center' | 'right' }): void;
  Select(
    id: string,
    o: InputOptions<SelectValue | string> & { values: SelectValue[]; icon?: string; tooltip?: Label },
  ): void;
  /** Another registered component. */
  Component(id: string, o?: { componentId?: string; payload?: Record<string, unknown> }): void;
  /** A titled box with buttons beside the title. @internal */
  Group(
    id: string,
    o: { title: string; actions?: (ButtonOptions & { id: string })[]; flat?: boolean; children: Children },
  ): void;
  /** One of the editor's own Vue components. @internal */
  View(id: string, o: { component: any; props?: Record<string, unknown> }): void;
  /** Your own element, for anything the controls above don't cover. */
  Element(id: string, o: { mount: (el: HTMLDivElement) => (() => void) | void }): void;
}
type Item = { kind: string; id: string; o: any; kids?: Item[] };

/** Run a describing function and keep what it asked for. */
function collect(run: (b: Builder) => void): Item[] {
  let list: Item[] = [];
  const order = (items: (string | OrderComponent)[]): void => {
    for (const c of items) {
      const spec = typeof c === 'string' ? { id: c } : c;
      list.push({
        kind: 'Component',
        id: (spec.key as string) ?? spec.id,
        o: { componentId: spec.id, payload: spec },
      });
    }
  };
  const nested = (children: Children | undefined): Item[] => {
    const outer = list;
    list = [];
    try {
      if (typeof children === 'function') {
        children();
      } else if (children) {
        order(children);
      }
      return list;
    } finally {
      list = outer;
    }
  };
  const builder = new Proxy({} as Builder, {
    get:
      (_, kind: string) =>
      (id: string, o: any = {}) => {
        const item: Item = { kind, id, o };
        if (kind === 'Section' || kind === 'ButtonGroup' || kind === 'Group') {
          item.kids = nested(o.children);
        }
        if (kind === 'Tabs') {
          item.kids = nested(o.tabs.find((t: { id: string }) => t.id === o.value)?.children);
        }
        list.push(item);
      },
  });
  run(builder);
  return list;
}

export const Icon = (props: { name?: string; sdk: Mixframe }): VNode | null => {
  const art =
    props.name && (props.sdk.ui.icons[props.name] ?? props.sdk.ui.icons[props.name.replace(/^@[^/]+\//, '')]);
  if (props.name && !art) {
    return /^(https?:|data:|blob:|\/)/.test(props.name)
      ? h('img', { class: 'icon', src: props.name, alt: '' })
      : null;
  }
  return art
    ? h('span', {
        class: 'icon',
        innerHTML: art.startsWith('<svg')
          ? art
          : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${art}</svg>`,
      })
    : null;
};
Icon.props = ['name', 'sdk'];

const digits = (step: number): number => Math.max(0, Math.min(4, -Math.floor(Math.log10(step) + 1e-9)));
/** A number you can type, arrow through, or drag sideways. */
export const NumberField = defineComponent({
  props: {
    o: { type: Object as PropType<any>, required: true },
    commit: { type: Function as PropType<() => void>, required: true },
    label: String,
  },
  setup(props) {
    const editing = ref<string | null>(null);
    const clamp = (v: number): number =>
      Math.min(props.o.max ?? Infinity, Math.max(props.o.min ?? -Infinity, v));
    const show = (): string => {
      const s = props.o.step ?? 1;
      return String(Number((props.o.value ?? 0).toFixed(Math.max(digits(s), s >= 1 ? 1 : 2))));
    };
    const apply = (): void => {
      if (editing.value === null) {
        return;
      }
      const v = Number(editing.value.replace(',', '.'));
      editing.value = null;
      if (Number.isFinite(v) && v !== props.o.value) {
        props.o.setValue(clamp(v));
        props.commit();
      }
    };
    const drag = (e: PointerEvent): void => {
      // Touch scrolls the panel and taps to type; dragging a value is for a mouse or pen.
      if (props.o.isDisabled || editing.value !== null || e.button !== 0 || e.pointerType === 'touch') {
        return;
      }
      const input = e.currentTarget as HTMLInputElement;
      const from = props.o.value;
      const x = e.clientX;
      let moved = false;
      const move = (m: PointerEvent): void => {
        if (!moved && Math.abs(m.clientX - x) < 3) {
          return;
        }
        if (!moved) {
          moved = true;
          input.setPointerCapture(e.pointerId);
        }
        m.preventDefault();
        const s = (props.o.step ?? 1) * (m.shiftKey ? 10 : m.altKey ? 0.1 : 1);
        props.o.setValue(clamp(Number((from + Math.round((m.clientX - x) / 2) * s).toFixed(5))));
      };
      const up = (): void => {
        input.removeEventListener('pointermove', move);
        input.removeEventListener('pointerup', up);
        input.removeEventListener('pointercancel', up);
        if (moved) {
          props.commit();
        } else {
          input.focus();
          input.select();
        }
      };
      e.preventDefault();
      input.addEventListener('pointermove', move);
      input.addEventListener('pointerup', up);
      input.addEventListener('pointercancel', up);
    };
    return () =>
      h('span', { class: 'number' }, [
        h('input', {
          type: 'text',
          inputmode: 'decimal',
          'aria-label': props.label,
          disabled: props.o.isDisabled,
          value: editing.value ?? show(),
          onPointerdown: drag,
          onInput: (e: Event) => {
            editing.value = (e.target as HTMLInputElement).value;
          },
          onBlur: apply,
          onKeydown: (e: KeyboardEvent) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              apply();
              (e.target as HTMLElement).blur();
            }
            if (e.key === 'Escape') {
              editing.value = null;
              (e.target as HTMLElement).blur();
            }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              editing.value = null;
              props.o.setValue(
                clamp(
                  props.o.value +
                    (e.key === 'ArrowUp' ? 1 : -1) * (props.o.step ?? 1) * (e.shiftKey ? 10 : 1),
                ),
              );
              props.commit();
            }
          },
        }),
        props.o.unit ? h('i', props.o.unit) : null,
      ]);
  },
});
const toHex = (c: Color): string =>
  `#${[c.r, c.g, c.b]
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
export const cssColor = (c: Color): string =>
  `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`;

const Popup = defineComponent({
  props: {
    sdk: { type: Object as PropType<Mixframe>, required: true },
    o: { type: Object as PropType<any>, required: true },
    id: { type: String, required: true },
    context: { type: Object as PropType<Shared>, required: true },
  },
  setup(props) {
    const open = ref(false);
    const root = ref<HTMLElement>();
    const menu = ref<HTMLElement>();
    const at = ref<Record<string, string>>({});
    // The menu lives directly in the editor, so no bar or panel it opens from can clip it or shift it.
    const frame = (): HTMLElement => root.value!.closest<HTMLElement>('.editor')!;
    const held = ref(false);
    const close = (): void => {
      if (!open.value) {
        return;
      }
      open.value = false;
      const wait = motion();
      if (!wait) {
        return;
      }
      held.value = true;
      setTimeout(() => {
        held.value = false;
      }, wait);
    };
    const outside = (e: PointerEvent): void => {
      const path = e.composedPath();
      if (open.value && !path.includes(root.value!) && !path.includes(menu.value!)) {
        close();
      }
    };
    onMounted(() => window.addEventListener('pointerdown', outside, true));
    onBeforeUnmount(() => window.removeEventListener('pointerdown', outside, true));
    const toggle = async (): Promise<void> => {
      if (open.value) {
        return close();
      }
      const r = root.value!.getBoundingClientRect();
      const f = frame().getBoundingClientRect();
      const below = f.bottom - r.bottom - 12;
      const above = r.top - f.top - 12;
      at.value = {
        left: '0px',
        top: '0px',
        minWidth: `${Math.max(180, r.width)}px`,
        maxHeight: `${Math.max(below, above, 120)}px`,
        visibility: 'hidden',
      };
      open.value = true;
      await nextTick();
      const m = menu.value;
      if (!m) {
        return;
      }
      const h = m.offsetHeight;
      const w = m.offsetWidth;
      const up = h > below && above > below;
      const tall = Math.min(h, Math.max(120, up ? above : below));
      at.value = {
        minWidth: at.value.minWidth!,
        maxHeight: `${Math.max(120, up ? above : below)}px`,
        left: `${Math.max(6, Math.min(r.left - f.left, f.width - w - 6))}px`,
        top: `${up ? r.top - f.top - tall - 4 : r.bottom - f.top + 4}px`,
      };
    };
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && open.value) {
        e.stopPropagation();
        close();
        root.value?.querySelector<HTMLElement>('button')?.focus();
      }
    };
    return () =>
      h('div', { class: 'popup', ref: root, onKeydown: escape }, [
        drawButton(
          props.sdk,
          props.id,
          {
            ...props.o,
            onClick: toggle,
            isActive: props.o.isActive || open.value,
            trailingIcon: props.o.showIndicator === false ? undefined : (props.o.trailingIcon ?? 'chevron'),
          },
          props.context.commit,
          { 'aria-expanded': open.value, 'aria-haspopup': 'true' },
        ),
        open.value || held.value
          ? h(Teleport, { to: frame() }, [
              h(
                'div',
                {
                  ref: menu,
                  'data-leaving': !open.value || undefined,
                  class: 'menu',
                  style: at.value,
                  role: 'menu',
                  onKeydown: escape,
                },
                draw(
                  props.sdk,
                  collect((b) => {
                    const kids = props.o.children;
                    props.context.within(b, () => {
                      if (typeof kids === 'function') {
                        kids({ close });
                      } else {
                        for (const c of kids ?? []) {
                          b.Component(
                            typeof c === 'string' ? c : (c.key ?? c.id),
                            typeof c === 'string' ? { componentId: c } : { componentId: c.id, payload: c },
                          );
                        }
                      }
                    });
                  }),
                  props.context,
                ),
              ),
            ])
          : null,
      ]);
  },
});
const Mount = defineComponent({
  props: {
    mount: { type: Function as PropType<(el: HTMLDivElement) => (() => void) | void>, required: true },
  },
  setup(props) {
    const el = ref<HTMLDivElement>();
    let off: (() => void) | void;
    onMounted(() => {
      off = props.mount(el.value!);
    });
    onBeforeUnmount(() => off?.());
    return () => h('div', { ref: el, class: 'mount' });
  },
});
/** Section with a title that folds. */
const Fold = defineComponent({
  props: {
    title: String,
    collapsed: Boolean,
    sdk: { type: Object as PropType<Mixframe>, required: true },
    id: { type: String, required: true },
    suffix: Object as PropType<any>,
    sortable: Object as PropType<Sortable>,
    commit: { type: Function as PropType<() => void>, required: true },
  },
  setup(props, { slots }) {
    const key = `nle.section.${props.id}`;
    const open = computed(() =>
      props.sdk.ui.getGlobalStateValue(key, props.sdk.ui.startsOpen(props.id) ?? !props.collapsed),
    );
    return () =>
      h('section', { class: ['section', { shut: props.title && !open.value }], 'data-section': props.id }, [
        props.title
          ? h('header', props.sortable ? sortable(props.sortable) : {}, [
              h(
                'button',
                {
                  type: 'button',
                  class: 'fold',
                  'aria-expanded': open.value,
                  onClick: () => props.sdk.ui.setGlobalStateValue(key, !open.value),
                },
                [h(Icon, { name: 'chevron', sdk: props.sdk }), props.sdk.i18n.translate(props.title)],
              ),
              props.suffix
                ? drawButton(
                    props.sdk,
                    `${props.id}.suffix`,
                    { variant: 'plain', ...props.suffix },
                    props.commit,
                  )
                : null,
            ])
          : null,
        h(Transition, { name: 'fold', css: motion() > 0 }, () =>
          !props.title || open.value ? h('div', { class: 'rows' }, slots.default?.()) : null,
        ),
      ]);
  },
});

/** How long something that closes stays for its way out: nothing for people who asked for less motion. */
export const motion = (): number => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 130);

interface Shared {
  commit: () => void;
  within: (b: Builder, run: () => void) => void;
}
function drawButton(
  sdk: Mixframe,
  id: string,
  o: ButtonOptions,
  commit: () => void,
  attrs: Record<string, unknown> = {},
): VNode {
  const t = (l?: Label): string | undefined => (l === undefined ? undefined : sdk.i18n.translate(l));
  return h(
    'button',
    {
      type: 'button',
      'data-about': t(o.about),
      class: [
        'button',
        o.variant ?? 'regular',
        o.color,
        o.size,
        {
          active: o.isActive || o.isSelected,
          bare: !o.label,
          quiet: o.quiet,
          left: o.labelAlignment === 'left',
        },
      ],
      'data-id': id,
      title:
        [t(o.tooltip) ?? (o.label ? undefined : t(o.inputLabel)), o.shortcut].filter(Boolean).join('  ') ||
        undefined,
      'aria-label': o.label ? undefined : (t(o.tooltip) ?? t(o.inputLabel) ?? id),
      'aria-pressed': o.isActive === undefined || attrs['aria-haspopup'] ? undefined : o.isActive,
      disabled: o.isDisabled || o.isLoading,
      onClick: async () => {
        try {
          await o.onClick?.();
          commit();
        } catch (e) {
          report(sdk, e);
        }
      },
      ...attrs,
    },
    [
      o.isLoading ? h('span', { class: 'spinner' }) : o.icon ? h(Icon, { name: o.icon, sdk }) : null,
      o.label ? h('span', { class: 'label' }, t(o.label)) : null,
      o.trailingIcon ? h(Icon, { name: o.trailingIcon, sdk, class: 'trailing' }) : null,
    ],
  );
}
export function report(sdk: Mixframe, e: unknown): void {
  if ((e as Error)?.name === 'AbortError') {
    return;
  }
  const no =
    (e instanceof EngineError || e instanceof CommandError) &&
    !/\d+ does not exist|undefined/.test(e.message);
  /* “You can't do that here” is an answer, not a failure. */ if (!no) {
    console.error(e);
  }
  sdk.ui.showNotification({ type: no ? 'warning' : 'error', message: (e as Error)?.message ?? String(e) });
}

function options(values: SelectValue[], t: (l?: Label) => string | undefined): VNode[] {
  const one = (v: SelectValue): VNode => h('option', { value: v.id, key: v.id }, t(v.label));
  const groups = [...new Set(values.map((v) => v.group))];
  return groups.flatMap((g) => {
    const own = values.filter((v) => v.group === g).map(one);
    return g ? [h('optgroup', { label: t(g), key: `group-${g}` }, own)] : own;
  });
}
function draw(sdk: Mixframe, items: Item[], c: Shared): VNode[] {
  const t = (l?: Label): string | undefined => (l === undefined ? undefined : sdk.i18n.translate(l));
  const field = (item: Item, control: VNode | VNode[], wide = false): VNode => {
    const { o } = item;
    return h(
      'div',
      {
        class: ['field', o.inputLabelPosition === 'top' || wide ? 'top' : 'side'],
        key: item.id,
        'data-id': item.id,
      },
      [
        o.inputLabel !== undefined ? h('label', { title: t(o.inputLabel) }, t(o.inputLabel)) : null,
        h('div', { class: 'control' }, control),
        o.suffix ? drawButton(sdk, `${item.id}.suffix`, { variant: 'plain', ...o.suffix }, c.commit) : null,
      ],
    );
  };
  return items.map((item): VNode => {
    const { kind, id, o } = item;
    const name = t(o.inputLabel);
    const typing = {
      onKeydown: (e: KeyboardEvent) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT')) {
          (e.target as HTMLElement).blur();
        }
      },
      onChange: c.commit,
    };
    switch (kind) {
      case 'Button':
        return o.inputLabel !== undefined && o.label !== undefined
          ? field(item, drawButton(sdk, id, o, c.commit))
          : h('div', { class: 'cell', key: id }, [
              drawButton(sdk, id, o, c.commit),
              o.suffix ? drawButton(sdk, `${id}.suffix`, { variant: 'plain', ...o.suffix }, c.commit) : null,
            ]);
      case 'ButtonGroup':
        return field(
          item,
          h('div', { class: 'group', role: 'group', 'aria-label': name }, draw(sdk, item.kids!, c)),
        );
      case 'Dropdown':
        return o.inputLabel !== undefined
          ? field(item, h(Popup, { sdk, o, id, context: c }))
          : h(Popup, { sdk, o, id, context: c, key: id });
      case 'Section':
        return h(
          Fold,
          {
            key: id,
            id,
            sdk,
            title: o.title,
            collapsed: o.collapsed,
            suffix: o.suffix,
            sortable: o.sortable,
            commit: c.commit,
          },
          () => draw(sdk, item.kids!, c),
        );
      case 'Group':
        return h(
          'div',
          {
            class: ['bunch', { flat: o.flat }],
            role: 'group',
            'aria-label': t(o.title),
            key: id,
            'data-id': id,
          },
          [
            h('header', [
              h('span', { title: t(o.title) }, t(o.title)),
              ...(o.actions ?? [])
                .filter(Boolean)
                .map((a: any) => drawButton(sdk, `${id}.${a.id}`, { variant: 'plain', ...a }, c.commit)),
            ]),
            ...draw(sdk, item.kids!, c),
          ],
        );
      case 'Separator':
        return h('hr', { key: id });
      case 'Spinner':
        return h('div', { class: 'waiting', key: id }, [h('span', { class: 'spinner' }), t(o.label)]);
      case 'Tabs':
        return h('div', { class: 'tabs', key: id, 'data-id': id }, [
          h(
            'div',
            { role: 'tablist' },
            o.tabs.map((tab: any) =>
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': tab.id === o.value,
                  disabled: tab.isDisabled,
                  title: t(tab.tooltip),
                  onClick: () => o.setValue(tab.id),
                },
                [tab.icon ? h(Icon, { name: tab.icon, sdk }) : null, t(tab.label)],
              ),
            ),
          ),
          ...draw(sdk, item.kids!, c),
        ]);
      case 'Checkbox':
        return h('label', { class: 'check', key: id, 'data-id': id }, [
          h('input', {
            type: 'checkbox',
            checked: o.value,
            disabled: o.isDisabled,
            onChange: (e: Event) => {
              o.setValue((e.target as HTMLInputElement).checked);
              c.commit();
            },
          }),
          h('span', name),
          o.suffix ? drawButton(sdk, `${id}.suffix`, { variant: 'plain', ...o.suffix }, c.commit) : null,
        ]);
      case 'TextArea':
        return field(
          item,
          h('textarea', {
            rows: 3,
            value: o.value,
            placeholder: t(o.placeholder),
            disabled: o.isDisabled,
            'aria-label': name,
            onInput: (e: Event) => o.setValue((e.target as HTMLTextAreaElement).value),
            ...typing,
          }),
          true,
        );
      case 'TextInput':
        return field(
          item,
          h('input', {
            type: 'text',
            ...(o.fit ? { size: Math.max(6, (o.value ?? '').length + 1), 'data-fit': '' } : {}),
            value: o.value,
            placeholder: t(o.placeholder),
            disabled: o.isDisabled,
            'aria-label': name,
            onInput: (e: Event) => o.setValue((e.target as HTMLInputElement).value),
            ...typing,
          }),
        );
      case 'NumberInput':
        return field(item, h(NumberField, { o, commit: c.commit, label: name }));
      case 'Slider':
        return field(item, [
          h('input', {
            type: 'range',
            min: o.min,
            max: o.max,
            step: o.step ?? (o.max - o.min) / 100,
            value: o.value,
            disabled: o.isDisabled,
            'aria-label': name,
            style: {
              '--at': `${((o.value - o.min) / (o.max - o.min)) * 100}%`,
              '--zero': o.centered ? '50%' : '0%',
            },
            onInput: (e: Event) => o.setValue(Number((e.target as HTMLInputElement).value)),
            onChange: c.commit,
            onKeydown: (e: KeyboardEvent) => e.stopPropagation(),
          }),
          h(NumberField, { o: { step: (o.max - o.min) / 100, ...o }, commit: c.commit, label: name }),
        ]);
      case 'ColorInput': {
        const set = (color: Partial<Color>): void => o.setValue({ ...o.value, ...color });
        const parse = (v: string): Partial<Color> => ({
          r: parseInt(v.slice(1, 3), 16) / 255,
          g: parseInt(v.slice(3, 5), 16) / 255,
          b: parseInt(v.slice(5, 7), 16) / 255,
        });
        return field(
          item,
          h('div', { class: 'color' }, [
            h('span', { class: 'swatch' }, [
              h('span', { style: { background: cssColor(o.value) } }),
              h('input', {
                type: 'color',
                value: toHex(o.value),
                disabled: o.isDisabled,
                'aria-label': name,
                onInput: (e: Event) => set(parse((e.target as HTMLInputElement).value)),
                onChange: c.commit,
              }),
            ]),
            h('input', {
              type: 'text',
              value: toHex(o.value).slice(1).toUpperCase(),
              maxlength: 7,
              'aria-label': `${name} hex`,
              ...typing,
              onChange: (e: Event) => {
                const v = (e.target as HTMLInputElement).value.replace('#', '');
                if (/^[0-9a-f]{6}$/i.test(v)) {
                  set(parse(`#${v}`));
                  c.commit();
                }
              },
            }),
            h(NumberField, {
              o: {
                value: Math.round(o.value.a * 100),
                min: 0,
                max: 100,
                step: 1,
                setValue: (v: number) => set({ a: v / 100 }),
              },
              commit: c.commit,
              label: `${name} opacity`,
            }),
          ]),
        );
      }
      case 'Select':
        return field(
          item,
          h(
            'select',
            {
              value: typeof o.value === 'string' ? o.value : o.value?.id,
              disabled: o.isDisabled,
              'aria-label': name ?? t(o.tooltip),
              onKeydown: (e: KeyboardEvent) => e.stopPropagation(),
              onChange: (e: Event) => {
                const v = o.values.find((x: SelectValue) => x.id === (e.target as HTMLSelectElement).value);
                o.setValue(typeof o.value === 'string' ? v.id : v);
                c.commit();
              },
            },
            options(o.values, t),
          ),
        );
      case 'Library':
        return h(sdk.controlOf('Library')!, {
          sdk,
          entries: o.entries,
          onSelect: o.onSelect,
          searchable: o.searchable ?? true,
          key: id,
        });
      case 'MediaPreview':
        return h(
          'div',
          {
            class: ['preview', o.size],
            key: id,
            style: o.preview?.type === 'color' ? { background: cssColor(o.preview.color) } : {},
          },
          [
            o.preview?.type === 'image'
              ? h('img', { src: sdk.engine.editor.getAbsoluteURI(o.preview.uri), alt: '' })
              : null,
            o.action ? drawButton(sdk, `${id}.action`, o.action, c.commit) : null,
          ],
        );
      case 'Heading':
        return h('h3', { key: id }, t(o.content));
      case 'Text':
        return h('p', { key: id, class: 'note', style: { textAlign: o.align } }, t(o.content));
      case 'Component':
        return h(Built, { sdk, id: o.componentId ?? id, payload: o.payload, key: id });
      case 'Element':
        return h(Mount, { mount: o.mount, key: id });
      case 'View':
        return h(o.component, { sdk, ...o.props, key: id });
      default:
        return h('p', { class: 'note error', key: id }, `Unknown control "${kind}"`);
    }
  });
}

let projected = 0;
/** Host content, projected from the page's light DOM so the page's styles reach it. */
const Projected = defineComponent({
  props: {
    sdk: { type: Object as PropType<Mixframe>, required: true },
    name: { type: String, required: true },
    content: { type: Object as PropType<SlotContent>, required: true },
    data: Object as PropType<Record<string, unknown>>,
  },
  setup(props) {
    const slot = `${props.name}#${++projected}`;
    const element = Object.assign(document.createElement('div'), { slot });
    element.style.display = 'contents';
    const context = (): SlotContext => ({
      engine: props.sdk.engine,
      editor: props.sdk,
      cesdk: props.sdk,
      name: props.name,
      data: props.data ?? {},
    });
    let result: ReturnType<NonNullable<SlotContent['mount']>>;
    onMounted(() => {
      props.sdk.root!.append(element);
      result = props.content.mount!(element, context());
    });
    watch([() => props.sdk.tick.value, () => props.data], () => {
      if (result && typeof result === 'object') {
        result.update?.(context());
      }
    });
    onBeforeUnmount(() => {
      if (typeof result === 'function') {
        result();
      } else if (result) {
        result.destroy?.();
      }
      element.remove();
    });
    return () => h('slot', { name: slot });
  },
});
function slotted(sdk: Mixframe, name: string, data?: Record<string, unknown>): VNode | null {
  const content = sdk.ui.slots.get(name);
  if (!content) {
    return null;
  }
  return content.mount
    ? h(Projected, { sdk, name, content, data, key: name })
    : h(Built, { sdk, id: name, payload: data, render: content.render, key: name });
}
/** A replaceable region: `name:before`, then the host's version or ours, then `name:after`. */
export const Area = defineComponent({
  props: {
    sdk: { type: Object as PropType<Mixframe>, required: true },
    name: { type: String, required: true },
    data: Object as PropType<Record<string, unknown>>,
    single: Boolean,
  },
  setup(props, { slots }) {
    return () => {
      const { sdk, name, data } = props;
      const own = slotted(sdk, name, data);
      return [
        slotted(sdk, `${name}:before`, data),
        own ?? (props.single ? h('slot', { name }, slots.default?.()) : slots.default?.()),
        slotted(sdk, `${name}:after`, data),
      ];
    };
  },
});

/** One registered component or panel on screen. */
export const Built = defineComponent({
  props: {
    sdk: { type: Object as PropType<Mixframe>, required: true },
    id: { type: String, required: true },
    payload: Object as PropType<Record<string, unknown>>,
    panel: Boolean,
    render: Function as PropType<BuilderRenderFunction>,
  },
  setup(props) {
    const { sdk } = props;
    const local = ref<Record<string, unknown>>({});
    const commit = (): void => sdk.engine.editor.addUndoStep();
    const state = <T>(key: string, initial?: T) => ({
      value: (key in local.value ? local.value[key] : initial) as T,
      setValue: (v: T) => {
        local.value = { ...local.value, [key]: v };
      },
    });
    const global = <T>(key: string, initial?: T) => ({
      value: sdk.ui.getGlobalStateValue<T>(key, initial),
      setValue: (v: T) => sdk.ui.setGlobalStateValue(key, v),
    });
    let current: Builder;
    // Dropdowns draw later than their component, so calls go to whichever pass is running.
    const builder = new Proxy({} as Builder, { get: (_, kind: string) => (current as any)[kind] });
    const context: RenderContext = {
      builder,
      engine: sdk.engine,
      editor: sdk,
      cesdk: sdk,
      state,
      global,
      renderOptimizedSmallViewport: false,
      experimental: { builder, global },
    };
    const within = (b: Builder, run: () => void): void => {
      const outer = current;
      current = b;
      try {
        run();
      } finally {
        current = outer;
      }
    };
    return () => {
      sdk.watchDocument();
      if (!sdk.ui.shows(props.id, props.payload?.key)) {
        return null;
      }
      if (props.id === 'ly.img.spacer') {
        return h('span', { class: 'spacer' });
      }
      if (props.id === 'ly.img.separator') {
        return h('hr');
      }
      const replaced = props.render ? null : slotted(sdk, props.id, props.payload);
      if (replaced) {
        return replaced;
      }
      const mount = props.panel && sdk.ui.mounts.get(props.id);
      if (mount) {
        return h(Mount, { mount });
      }
      const render = props.render ?? (props.panel ? sdk.ui.panelRenderers : sdk.ui.components).get(props.id);
      if (!render || !sdk.feature.isEnabled(props.id)) {
        return null;
      }
      try {
        const items = collect((b) => within(b, () => render({ ...context, payload: props.payload })));
        return h('div', { class: 'built', 'data-component': props.id }, draw(sdk, items, { commit, within }));
      } catch (e) {
        console.error(`"${props.id}" could not be drawn`, e);
        return h('p', { class: 'note error' }, `${props.id}: ${(e as Error).message}`);
      }
    };
  },
});
