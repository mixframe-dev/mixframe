<script setup lang="ts">
/** Right-click menu of the timeline: the things people do to clips, from the same commands as everywhere else. */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { MARKER_COLORS } from '../../scene/timeline/markers';
import { report } from '../../editor/components/builder';
import { editMarker, markAt, type MarkerSpot } from './marks';
import { openInSource } from '../source-monitor/open';
import { dropPicked, picked } from '../../editor/state/picked-cut';
import type { Feature } from '../../editor/state/presets';
import type { Mixframe } from '../../editor/sdk';
const {
  sdk,
  x,
  y,
  clip,
  marker,
  items: given,
} = defineProps<{
  sdk: Mixframe;
  x: number;
  y: number;
  clip: number | null;
  marker?: MarkerSpot | undefined;
  /** A menu made elsewhere. */
  items?: (Entry | null)[] | undefined;
}>();
const emit = defineEmits<{ close: [] }>();
const k = (id: string): string | undefined => sdk.shortcuts.label(id);
const { engine, edits: E, commands } = sdk;
const B = engine.block;
const root = ref<HTMLElement>();
const at = ref({ left: x, top: y });
const t = (s: string): string => sdk.i18n.translate(s);
interface Entry {
  label: string;
  key?: string | undefined;
  run: () => unknown;
  off?: boolean;
  f?: Feature;
  /** Offer marker colors instead of a line of text. */
  color?: string;
  /** Other colors than those of markers, and what picking one does. */
  colors?: Record<string, string>;
  paint?: (color: string) => void;
}
/** Leaves out what is switched off, and separators with nothing between them. */
const items = computed(() =>
  all.value
    .filter((i) => !i?.f || sdk.ui.hasFeature(i.f))
    .filter((i, n, l) => i !== null || (n > 0 && n < l.length - 1 && l[n - 1] !== null)),
);
const all = computed((): (Entry | null)[] => {
  const ids = B.findAllSelected();
  const kind = (id: number): string => B.getType(id).split('/').pop()!;
  const act =
    (id: string, args = {}) =>
    () =>
      commands.run(id, args);
  const some = ids.length > 0;
  const linked = ids.some((id) => E.cuts.linked(id).length > 1);
  const one = ids.length === 1 ? ids[0]! : null;
  const group = ids.find((id) => kind(id) === 'group');
  const sound = ids.filter(
    (id) => kind(id) === 'graphic' && E.mediaOf(id) !== null && !B.isMuted(E.mediaOf(id)!),
  );
  if (given) {
    return given;
  }
  // --- captions that follow the sound ---
  const S = E.spoken;
  const L = sdk.listening;
  const lane = S.track();
  const said = lane !== null && ids.length > 0 && ids.every((id) => B.getParent(id) === lane);
  const cc = 'captions' as Feature;
  const on = S.shown();
  const show = async (): Promise<void> => {
    S.show(!on);
    engine.editor.addUndoStep();
    if (!on && L.missing().length && L.models.length) {
      await L.hear();
    }
  };
  const looks = (): void =>
    sdk.ui.openPanel('nle.panel.captions', { position: 'left', payload: { title: 'Captions' } });
  if (said) {
    const all = E.captions.list(lane);
    const now = E.now() - (one === null ? 0 : engine.runtime.evaluator.start(one));
    const word = one === null ? undefined : B.getTextTimings(one).find((w) => w.start >= now - 0.02);
    return [
      {
        label: 'Correct the words…',
        run: () => {
          looks();
          sdk.ui.setGlobalStateValue('nle.captions.focus', one ?? ids[0]!);
        },
      },
      ...(one === null
        ? []
        : [
            {
              label: 'Split at the playhead',
              off: !word || word.from === 0 || now < 0,
              run: () => E.captions.split(one, { letter: word!.from }),
            },
            {
              label: 'Join with the one before',
              off: all.indexOf(one) < 1,
              run: () => E.captions.merge(one),
            },
          ]),
      null,
      {
        label: 'Take these words out',
        key: k('selection.delete'),
        run: () => {
          for (const id of ids) {
            if (B.isValid(id)) {
              S.remove(id);
            }
          }
        },
      },
      null,
      { label: 'Style…', run: looks },
      { label: 'Hide captions', run: show },
    ];
  }
  if (sdk.ui.getGlobalStateValue<{ captions?: boolean } | null>('nle.menu', null)?.captions) {
    return [
      { label: on ? 'Hide captions' : 'Show captions', run: show },
      ...(on
        ? [
            { label: 'Style…', run: looks },
            {
              label: 'Stop following the sound',
              off: lane === null || !B.getChildren(lane).length,
              run: () => S.unlink(lane!),
            },
          ]
        : []),
    ];
  }
  if (marker) {
    const M = E.markers;
    const { index, uri, time } = marker;
    const now = index === null ? null : (M.list(uri)[index] ?? null);
    if (index === null || !now) {
      return [
        { label: 'Add a marker here', run: () => markAt(sdk, time, uri) },
        null,
        { label: 'Remove all markers', off: !M.list(uri).length, run: () => M.set([], uri) },
      ];
    }
    return [
      { label: 'Edit marker…', run: () => editMarker(sdk, index, uri) },
      { label: 'Color', color: now.color ?? 'yellow', run: () => {} },
      null,
      { label: 'Remove', run: () => M.remove(index, uri) },
      { label: 'Remove all markers', run: () => M.set([], uri) },
    ];
  }
  const cut = picked(sdk);
  if (cut) {
    const now =
      cut.side === 'join'
        ? B.getTransition(cut.clip)
        : E.isSound(cut.clip)
          ? null
          : B.getEdgeTransition(cut.clip, cut.side);
    const length = now !== null ? B.getDuration(now) : E.edges(cut.clip)[cut.side as 'head'];
    const swap = (type: string): void => {
      if (cut.side === 'join') {
        E.transition(cut.clip, type);
      } else {
        E.edge(cut.clip, cut.side, type);
      }
    };
    const last = (s: number): void => {
      if (cut.side === 'join') {
        E.setTransitionDuration(cut.clip, s);
      } else {
        E.setEdgeDuration(cut.clip, cut.side, s);
      }
    };
    return [
      ...(now === null
        ? []
        : [
            ...(
              [
                ['cross-fade', 'Dissolve'],
                ['fade-to-black', 'Dip to black'],
                ['wipe', 'Wipe'],
              ] as const
            ).map(([type, label]) => ({
              label,
              off: B.getType(now).endsWith(`/${type}`),
              run: () => swap(type),
            })),
            null,
          ]),
      ...[0.5, 1, 2].map((s) => ({ label: `${s} s`, off: Math.abs(length - s) < 0.01, run: () => last(s) })),
      null,
      {
        label: 'Settings',
        f: 'inspector' as Feature,
        run: () => sdk.ui.setGlobalStateValue('nle.side', 'design'),
      },
      { label: 'Remove', key: k('selection.delete'), run: () => dropPicked(sdk) },
    ];
  }
  // --- picture and sound ---
  const family = [...new Set(ids.flatMap((id) => E.cuts.linked(id)))];
  const both = (l: number[]): boolean =>
    l.some((id) => kind(id) === 'audio') && l.some((id) => kind(id) !== 'audio');
  const other = one !== null && !linked ? E.cuts.partner(one) : null;
  const f = 'linking' as Feature;
  const key = k('selection.link');
  const ties: Entry[] = linked
    ? [
        {
          f,
          key,
          label: both(family) ? 'Unlink audio and video' : 'Unlink',
          run: () => {
            E.cuts.unlink(ids);
            engine.store.select([clip!]);
          },
        },
      ]
    : other !== null
      ? [
          {
            f,
            key,
            label: kind(one!) === 'audio' ? 'Link to its video' : 'Link to its audio',
            run: () => {
              E.cuts.link([one!, other]);
              engine.store.select([one!, other]);
            },
          },
        ]
      : ids.length > 1
        ? [{ f, key, label: both(ids) ? 'Link audio and video' : 'Link', run: act('clip.link') }]
        : [];
  const ducks = (): Entry[] => {
    const l = [...new Set(ids.flatMap((id) => E.heard(id)))].map((id) => E.ducking(id));
    const f = 'ducking' as Feature;
    const page = E.page();
    const on = page !== null && B.getBool(page, 'duck/enabled');
    if (!l.length) {
      return [];
    }
    const all = (m: string): boolean => on && l.every((x) => x?.mode === m);
    const to = (mode: string) => act('audio.duck', { clips: ids, mode });
    return [
      all('Duck')
        ? { f, label: 'Stop ducking this', run: to('off') }
        : { f, label: 'Duck this under other sound', run: to('duck') },
      all('Lead')
        ? { f, label: 'Stop ducking others under this', run: to('off') }
        : { f, label: 'Duck others under this', run: to('lead') },
    ];
  };
  const speaks = (): Entry[] => {
    const D = sdk.dialogue;
    const l = D.heard(ids);
    const f = 'dialogue' as Feature;
    return l.length
      ? [
          ...(D.speakers.length
            ? [
                {
                  f,
                  label: D.copiers.length ? 'New line in this voice…' : 'New line…',
                  key: k('dialogue.say'),
                  run: () => D.show('say', l),
                },
              ]
            : []),
          ...(D.editors.length && l.length === 1
            ? [{ f, label: 'Change the words…', run: () => D.show('edit', l) }]
            : []),
        ]
      : [];
  };
  const reuse = (): Entry[] => {
    const f = 'components' as Feature;
    const C = engine.components;
    const id = one;
    if (
      id === null ||
      (!['graphic', 'text', 'group', 'nest'].includes(kind(id)) &&
        !/\/(graphic|text|group)$/.test(B.getType(id)))
    ) {
      return [];
    }
    if (C.isComponent(id)) {
      return [
        { f, label: 'Add a copy that follows this', run: act('component.add', { component: id }) },
        { f, label: 'Stop reusing it', run: act('component.release', { clip: id }) },
      ];
    }
    const main = C.main(id);
    if (main === null) {
      return [{ f, label: 'Make it reusable', run: act('component.create', { clip: id }) }];
    }
    return [
      {
        f,
        label: B.getParent(main) === null ? 'Put the original on the timeline' : 'Go to the original',
        run: act('component.original', { clip: id }),
      },
      {
        f,
        label: 'Use this look everywhere',
        off: !C.restyled(id),
        run: act('component.push', { clip: id }),
      },
      {
        f,
        label: 'Undo the changes here',
        off: !C.changes(id).length,
        run: act('component.reset', { clip: id }),
      },
      { f, label: 'Stop following the original', run: act('component.detach', { clip: id }) },
    ];
  };
  if (!some || clip === null) {
    return [
      { label: 'Paste', key: k('paste'), run: () => sdk.actions.run('paste') },
      { f: 'adjustmentLayers' as Feature, label: 'Add an adjustment layer', run: act('clip.adjustment') },
      {
        f: 'split' as Feature,
        label: 'Cut all tracks here',
        key: k('timeline.cut-all'),
        run: act('timeline.cut-all'),
      },
    ];
  }
  return [
    ...(E.mediaOf(clip) !== null && !sdk.ui.model.phone
      ? [
          {
            f: 'sourceMonitor' as Feature,
            label: 'Open in the clip viewer',
            run: () => {
              openInSource(sdk, clip, E.now() - engine.runtime.evaluator.start(clip));
            },
          },
        ]
      : []),
    {
      f: 'split' as Feature,
      label: 'Cut at the playhead',
      key: k('selection.split'),
      run: () => sdk.actions.run('selection.split'),
    },
    {
      f: 'duplicate' as Feature,
      label: 'Duplicate',
      key: k('selection.duplicate'),
      run: () => sdk.actions.run('selection.duplicate'),
    },
    { label: 'Copy', key: k('copy'), run: () => sdk.actions.run('copy') },
    {
      label: 'Paste attributes…',
      key: k('paste.attributes'),
      off: !E.copied,
      run: () => sdk.actions.run('paste.attributes'),
    },
    null,
    ...(sdk.ui.model.phone
      ? [{ label: 'Select several', run: () => sdk.ui.setGlobalStateValue('nle.several', true) }]
      : []),
    ...ties,
    ...(ids.some((id) => E.cuts.grouped(id))
      ? [
          {
            f: 'grouping' as Feature,
            label: 'Ungroup',
            key: k('selection.ungroup'),
            run: () => sdk.actions.run('selection.ungroup'),
          },
        ]
      : [
          group !== undefined && one !== null
            ? E.isNest(group)
              ? {
                  f: 'nesting' as Feature,
                  label: 'Undo the nest',
                  key: k('selection.ungroup'),
                  run: act('clip.unnest', { clip: group }),
                }
              : {
                  f: 'grouping' as Feature,
                  label: 'Ungroup',
                  key: k('selection.ungroup'),
                  run: () => sdk.actions.run('selection.ungroup'),
                }
            : {
                f: 'grouping' as Feature,
                label: 'Group',
                key: k('selection.group'),
                run: () => sdk.actions.run('selection.group'),
                off: ids.length < 2,
              },
        ]),
    ...(ids.length > 1 &&
    B.isGroupable(ids.filter((id) => kind(id) !== 'audio')) &&
    ids.filter((id) => kind(id) !== 'audio').length > 1
      ? [
          {
            f: 'grouping' as Feature,
            label: 'Combine into one picture',
            run: () => sdk.actions.run('selection.combine'),
          },
        ]
      : []),
    ...(B.isCombinable(ids)
      ? (
          [
            ['union', 'Join the shapes'],
            ['subtract', 'Cut out of the lowest shape'],
            ['intersect', 'Keep where they overlap'],
            ['exclude', 'Keep where they don’t overlap'],
          ] as const
        ).map(([k, label]) => ({ f: 'shapes' as Feature, label, run: () => sdk.actions.run(`shapes.${k}`) }))
      : []),
    ...(one !== null && E.isNest(one)
      ? [{ f: 'nesting' as Feature, label: 'Open the nest', run: () => E.enter(one) }]
      : [
          {
            f: 'nesting' as Feature,
            label: 'Nest',
            key: k('clip.nest'),
            run: act('clip.nest'),
            off: ids.every((id) => kind(id) === 'audio'),
          },
        ]),
    ...(ids.some((id) => E.mediaOf(id) !== null)
      ? [
          {
            f: 'speed' as Feature,
            label: 'Speed and duration…',
            key: k('clip.speed-window'),
            run: () => sdk.ui.setGlobalStateValue('nle.quick', 'speed'),
          },
          {
            f: 'inspector' as Feature,
            label: 'Audio gain…',
            key: k('audio.gain-window'),
            run: () => sdk.ui.setGlobalStateValue('nle.quick', 'gain'),
          },
        ]
      : []),
    ...speaks(),
    ...((): Entry[] => {
      const heard = ids
        .flatMap((id) => E.cuts.linked(id))
        .filter((id, i, l) => l.indexOf(id) === i && E.markers.uriOf(id));
      const uris = [...new Set(heard.map((id) => E.markers.uriOf(id)!))];
      if (!heard.length || !(on || L.models.length)) {
        return [];
      }
      const left = heard.every((id) => S.leaves(id));
      return [
        ...(lane === null
          ? []
          : [
              {
                f: cc,
                label: left ? 'Put back in the captions' : 'Leave out of the captions',
                run: () => heard.forEach((id) => S.leave(id, !left)),
              },
            ]),
        ...(L.models.length && uris.length === 1
          ? [
              {
                f: cc,
                label: S.has(uris[0]!) ? 'Listen to this again' : 'Write down what is said',
                off: L.state.now === uris[0],
                run: () => L.again(uris[0]!),
              },
            ]
          : []),
      ];
    })(),
    ...ducks(),
    {
      f: 'inspector' as Feature,
      label: ids.some((id) => !B.isVisible(id)) ? 'Enable' : 'Disable',
      key: k('clip.toggle'),
      run: act('clip.enable', { on: ids.some((id) => !B.isVisible(id)) }),
    },
    ...(one !== null && E.mediaOf(one) !== null
      ? [
          {
            f: 'speed' as Feature,
            label: B.isReversed(E.mediaOf(one)!) ? 'Play forwards' : 'Play backwards',
            run: () => E.reverse(one),
          },
        ]
      : []),
    ...(sound.length
      ? [
          {
            f: 'detachAudio' as Feature,
            label: 'Detach audio',
            run: act('clip.detach-audio', { clips: sound }),
          },
          {
            f: 'freezeFrame' as Feature,
            label: 'Freeze this frame',
            run: act('clip.freeze', { clip: sound[0]! }),
            off: one === null && !linked,
          },
        ]
      : []),
    ...reuse(),
    {
      f: 'adjustmentLayers' as Feature,
      label: 'Add an adjustment layer above',
      run: () => {
        const from = Math.min(...ids.map((id) => engine.runtime.evaluator.start(id)));
        const to = Math.max(...ids.map((id) => engine.runtime.evaluator.end(id)));
        return commands.run('clip.adjustment', { start: from, duration: to - from });
      },
    },
    null,
    ...(one !== null || linked
      ? [
          {
            f: 'effectControls' as Feature,
            label: 'Effect Controls',
            key: k('effects.toggle'),
            run: () => {
              sdk.ui.setGlobalStateValue('nle.effects', true);
              sdk.ui.setGlobalStateValue('nle.source.tab', 'effects');
            },
          },
        ]
      : []),
    ...(one !== null && sdk.ui.hasFeature('bins') && E.markers.uriOf(one)
      ? [
          {
            f: 'bins' as Feature,
            label: 'Show in the project',
            run: () => {
              sdk.ui.openPanel('ly.img.panel.assetLibrary', {
                position: 'left',
                payload: { key: 'media', entries: ['ly.img.media'], title: 'Media' },
              });
              sdk.ui.setGlobalStateValue('nle.bins.reveal', E.markers.uriOf(one));
            },
          },
        ]
      : []),
    ...(one !== null
      ? [
          {
            f: 'templateTools' as Feature,
            label: E.templates.isOpen(one) ? 'Lock it for others' : 'Others can change this',
            run: () => (E.templates.isOpen(one) ? E.templates.close(one) : E.templates.open(one)),
          },
        ]
      : []),
    {
      f: 'delete' as Feature,
      label: 'Delete',
      key: k('selection.delete'),
      run: () => sdk.actions.run('selection.delete'),
    },
    {
      f: 'delete' as Feature,
      label: 'Delete and close the gap',
      key: k('clip.ripple-delete'),
      run: act('clip.ripple-delete'),
    },
  ];
});
// What it was opened on can go away underneath it, through a key or someone else.
const mine = given ? [] : [...B.findAllSelected(), ...(clip === null ? [] : [clip])];
watch(sdk.tick, () => {
  if (mine.some((id) => !B.isValid(id))) {
    emit('close');
  }
});
async function pick(i: Entry): Promise<void> {
  emit('close');
  if (mine.some((id) => !B.isValid(id))) {
    return;
  }
  try {
    await i.run();
    engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
}
const paint = (color: string): Promise<void> =>
  pick({ label: '', run: () => E.markers.update(marker!.index!, { color }, marker!.uri) });
const away = (e: Event): void => {
  if (!e.composedPath().includes(root.value!)) {
    emit('close');
  }
};
onMounted(async () => {
  window.addEventListener('pointerdown', away, true);
  window.addEventListener('blur', away);
  await nextTick();
  const el = root.value!;
  const box = el.offsetParent!.getBoundingClientRect();
  at.value = {
    left: Math.max(4, Math.min(x, box.width - el.offsetWidth - 8)),
    top: Math.max(4, Math.min(y, box.height - el.offsetHeight - 8)),
  };
  el.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
});
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', away, true);
  window.removeEventListener('blur', away);
});
function key(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation();
    emit('close');
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') {
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  const all = [...root.value!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
  const i = all.indexOf((root.value!.getRootNode() as ShadowRoot).activeElement as HTMLElement);
  all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
}
</script>
<template>
  <div
    ref="root"
    class="menu context"
    role="menu"
    :style="{ left: `${at.left}px`, top: `${at.top}px` }"
    @keydown="key"
    @contextmenu.prevent
  >
    <template v-for="(i, n) in items" :key="n"
      ><div v-if="i?.color" class="swatches" role="group" :aria-label="t('Color')">
        <button
          v-for="(css, id) in i.colors ?? MARKER_COLORS"
          :key="id"
          type="button"
          role="menuitemradio"
          :aria-checked="i.color === id"
          :aria-label="t(id)"
          :data-color="id"
          :title="t(String(id).replace(/^./, (c) => c.toUpperCase()))"
          :style="{ '--c': css }"
          @click="i.paint ? pick({ label: '', run: () => i!.paint!(String(id)) }) : paint(String(id))"
        />
      </div>
      <button
        v-else-if="i"
        type="button"
        role="menuitem"
        class="button plain left"
        :disabled="i.off"
        @click="pick(i)"
      >
        <span class="label">{{ t(i.label) }}</span><kbd v-if="i.key">{{ i.key }}</kbd>
      </button>
      <hr v-else
    /></template>
  </div>
</template>
