import { inGenerate, modelType } from '../../ai/model-types';
import {
  type Input,
  defaultsOf,
  type InputField,
  type MediaRef,
  mapInput,
  isMediaField,
  checkInput,
} from '../../core/schema/fields';
import { report } from '../../editor/components/builder';
import { form } from '../../editor/components/schema-form';
import type { Mixframe } from '../../editor/sdk';
import type { RenderContext } from '../../editor/api/types';
import ConnectCard from './ConnectCard.vue';
import Jobs from './Jobs.vue';
import MaskPainter from '../masks/MaskPainter.vue';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;
/** Media in a form: a clip, the frame at the playhead, or a file. */
type Pick = { clip: Id } | { frame: true } | MediaRef;
const money = (c: { amount: number; unit: string }): string =>
  /^[A-Z]{3}$/.test(c.unit)
    ? new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: c.unit,
        maximumFractionDigits: c.amount < 0.1 ? 3 : 2,
      }).format(c.amount)
    : `${Math.round(c.amount * 100) / 100} ${c.unit}`;

/** Removing backgrounds on this computer has a button of its own, and is no reason for this panel to be there. */
export const cutoutAlone = (sdk: Mixframe, type: string): boolean =>
  type === 'background-removal' &&
  sdk.engine.runtime.evaluator.still &&
  sdk.providers.list(type).every((p) => p.local);

export function generatePanels(sdk: Mixframe): void {
  const { ui, engine, providers, generator } = sdk;
  const B = engine.block;
  /** Only what this kind of editor can hold. */
  const fits = (output: string): boolean =>
    !sdk.product.media ||
    !['image', 'video', 'audio'].includes(output) ||
    sdk.product.media.includes(output as 'image');
  const types = () =>
    providers.types().filter((t) => inGenerate(t.id) && providers.allowed(t.id) && fits(t.output));
  const PANEL = 'nle.panel.generate';
  const openGenerate = (type?: string, clip?: Id): void => {
    if (type) {
      ui.setGlobalStateValue('nle.generate.type', type);
    }
    if (clip !== undefined) {
      ui.setGlobalStateValue('nle.generate.clip', clip);
    }
    ui.openPanel(PANEL, { position: 'left', payload: { title: 'Generate' } });
  };
  const prices = new Map<string, string>();
  function finished(type: string, d: { clips: Id[]; result: { text?: string; data?: any } }): void {
    if (d.clips.length || modelType(type).output !== 'data') {
      return;
    }
    const text = d.result.text ?? (typeof d.result.data === 'string' ? d.result.data : d.result.data?.text);
    ui.showNotification({
      type: 'success',
      message: text ? String(text).slice(0, 400) : `${modelType(type).label}: finished`,
      duration: 'long',
    });
  }

  ui.registerComponent('nle.generate.dock', ({ builder: b }) => {
    if (!types().length && !ui.hasFeature('generate')) {
      return;
    }
    const open = ui.isPanelOpen(PANEL);
    b.Button('generate', {
      label: 'Generate',
      icon: 'spark',
      variant: 'plain',
      isActive: open,
      onClick: () => (open ? ui.closePanel(PANEL) : openGenerate()),
    });
  });
  ui.registerPanel(PANEL, ({ builder: b, global }: RenderContext) => {
    const list = types();
    if (!list.length) {
      if (sdk.connections.offered) {
        b.View('connect', {
          component: ConnectCard,
          props: {
            sdk,
            about: 'Makes images, video, music and speech from what you describe.',
            purposes: ['speech', 'image', 'imageEdit', 'video', 'videoFromImage', 'music'],
          },
        });
      } else {
        b.Text('none', { content: 'No models are connected.' });
      }
      return;
    }
    const chosen = global<string>('nle.generate.type', list[0]!.id);
    const type = list.some((t) => t.id === chosen.value) ? chosen.value : list[0]!.id;
    const t = modelType(type);
    const all = providers.list(type);
    const which = global<string>(`nle.generate.provider.${type}`, all[0]!.id);
    const provider = all.find((p) => p.id === which.value) ?? all[0]!;
    const schema = providers.inputs(type, provider.id);
    const values = global<Input>(`nle.generate.values.${type}.${provider.id}`, defaultsOf(schema));
    const pinned = global<Id | null>('nle.generate.clip', null);
    const fits = (clip: Id, f: InputField): boolean => {
      const k = B.isValid(clip) ? generator.kind(clip) : null;
      return k !== null && (!f.accept || [f.accept].flat().includes(k));
    };
    // Media left alone follows the selection, so picking a clip is enough.
    const auto = (key: string, f: InputField): Pick | undefined => {
      if (!f.required && key !== t.source) {
        return undefined;
      }
      const c = [...(pinned.value !== null ? [pinned.value] : []), ...B.findAllSelected()].find((x) =>
        fits(x, f),
      );
      return c === undefined ? undefined : { clip: c };
    };
    const store = `nle.generate.values.${type}.${provider.id}`;
    const root = {
      get: () => ui.getGlobalStateValue<Input>(store, values.value),
      set: (v: Input) => ui.setGlobalStateValue(store, v),
    };
    if (list.length > 1) {
      b.Select('type', {
        value: type,
        tooltip: 'What to make',
        setValue: (v) => {
          chosen.setValue(v as string);
          pinned.setValue(null);
        },
        values: list.map((x) => ({ id: x.id, label: x.label, group: x.group })),
      });
    } else {
      b.Text('type', { content: t.label });
    }
    if (all.length > 1) {
      b.Select('provider', {
        inputLabel: 'Model',
        value: provider.id,
        setValue: (v) => which.setValue(v as string),
        values: all.map((p) => ({ id: p.id, label: p.label ?? p.id })),
      });
    }
    const warmth = providers.warmth(type, provider.id);
    if (warmth) {
      b.Text('warm', {
        content: `${warmth.message ?? 'Getting ready'}${warmth.progress !== undefined ? ` (${Math.round(warmth.progress * 100)}%)` : ''}`,
      });
    }
    if (provider.description) {
      b.Text('about', { content: provider.description });
    }
    sdk.connections.said(type, provider.id).forEach((line, i) => b.Text(`takes.${i}`, { content: line }));
    form(
      b,
      sdk,
      `${type}.${provider.id}`,
      schema,
      root,
      ({ id, label, field: f, value, set, suffix, top, beside }) => {
        if (f.type === 'mask') {
          const of = f.of ?? 'image';
          const near = beside(of);
          const base = (near.value ?? (top && near.field ? auto(of, near.field) : undefined)) as
            Pick | undefined;
          const uri =
            base &&
            ('clip' in base ? generator.mediaOf(base.clip)?.uri : 'uri' in base ? base.uri : undefined);
          const drawn =
            base && 'clip' in base && B.isValid(base.clip) ? sdk.edits.masks.list(base.clip).length : 0;
          if (drawn) {
            b.Text(id, { content: `Uses the ${drawn === 1 ? 'mask' : `${drawn} masks`} drawn on the clip.` });
            return;
          }
          if (of === 'video') {
            b.Text(id, { content: 'Mark the area with a mask on the clip. Masks can follow what moves.' });
            if (base && 'clip' in base) {
              b.Button(`${id}.draw`, {
                label: 'Add a mask',
                icon: 'ellipse',
                onClick: () => {
                  const clip = base.clip as Id;
                  const mask = sdk.edits.masks.add(clip, 'ellipse');
                  B.select(clip);
                  ui.setGlobalStateValue('nle.mask', { clip, mask });
                },
              });
            }
            return;
          }
          if (uri) {
            b.View(`${id}.${uri}`, {
              component: MaskPainter,
              props: { image: uri, label, onChange: (m: MediaRef | null) => set(m ?? undefined) },
            });
          } else {
            b.Text(id, { content: 'Pick an image, then paint over the part to change.' });
          }
          return;
        }
        const v = (value as Pick | undefined) ?? (top ? auto(id.slice(6), f) : undefined);
        const accept = [f.accept ?? ['image' as const, 'video' as const, 'audio' as const]].flat();
        const kind =
          v &&
          ('clip' in v
            ? generator.kind(v.clip)
            : 'frame' in v
              ? 'image'
              : (v.mimeType?.split('/')[0] ?? 'file'));
        const shown = !v
          ? `Choose ${accept[0] === 'image' ? 'an' : 'a'} ${accept[0] === 'audio' ? 'sound' : accept[0]}`
          : 'clip' in v
            ? sdk.utils.generateBlockName(v.clip)
            : 'frame' in v
              ? 'Frame at the playhead'
              : (v.name ?? 'File');
        b.Dropdown(id, {
          inputLabel: label,
          label: shown,
          suffix,
          icon: kind === 'audio' ? 'audio' : v ? 'image' : 'plus',
          children: ({ close }) => {
            const item = (id: string, text: string, icon: string, run: () => unknown): void =>
              b.Button(id, {
                label: text,
                icon,
                variant: 'plain',
                labelAlignment: 'left',
                onClick: async () => {
                  close();
                  await run();
                },
              });
            for (const c of B.findAllSelected().filter((x) => fits(x, f))) {
              item(`clip${c}`, `Selected: ${sdk.utils.generateBlockName(c)}`, 'check', () =>
                set({ clip: c }),
              );
            }
            if (accept.includes('image')) {
              item('frame', 'Frame at the playhead', 'image', () => set({ frame: true }));
            }
            item('file', 'Upload…', 'upload', async () => {
              const [file] = await sdk.utils.pickFiles(accept.map((a) => `${a}/*`).join(','), false);
              if (file) {
                const d = await sdk.utils.store(file);
                const m = d.meta!;
                set({
                  uri: engine.editor.getAbsoluteURI(m.uri!),
                  mimeType: m.mimeType,
                  name: file.name,
                  width: m.width,
                  height: m.height,
                  ...(m.duration ? { duration: Number(m.duration) } : {}),
                });
              }
            });
            if (value !== undefined) {
              item('clear', 'Clear', 'close', () => set(undefined));
            }
          },
        });
      },
    );
    /** The form as a request. Files chosen here are named the way the assistant names them. */
    const covered = (k: string, f: InputField): Pick | undefined => {
      const of = f.of ?? 'image';
      const base = (values.value[of] as Pick | undefined) ?? (schema[of] ? auto(of, schema[of]!) : undefined);
      return values.value[k] === undefined &&
        base &&
        'clip' in base &&
        B.isValid(base.clip) &&
        sdk.edits.masks.list(base.clip).length
        ? { clip: base.clip }
        : undefined;
    };
    const input = (): Input =>
      mapInput(
        schema,
        {
          ...values.value,
          ...Object.fromEntries(
            Object.entries(schema)
              .filter(([, f]) => f.type === 'mask')
              .flatMap(([k, f]) => {
                const c = covered(k, f);
                return c ? [[k, c]] : [];
              }),
          ),
          ...Object.fromEntries(
            Object.entries(schema)
              .filter(([k, f]) => f.type === 'media' && values.value[k] === undefined)
              .flatMap(([k, f]) => {
                const c = auto(k, f);
                return c ? [[k, c]] : [];
              }),
          ),
        },
        (f, v) => {
          if (!isMediaField(f)) {
            return undefined;
          }
          const p = v as Pick | undefined;
          return { value: p && 'clip' in p ? String(p.clip) : p && 'frame' in p ? 'frame' : p };
        },
      );
    let missing: string | undefined;
    // Files are fetched when the job starts, so a stand-in is enough to see whether one was chosen.
    try {
      checkInput(
        schema,
        mapInput(schema, input(), (f, v) =>
          isMediaField(f) && typeof v === 'string' ? { value: { uri: v } } : undefined,
        ),
      );
    } catch (e) {
      missing = (e as Error).message;
    }
    const key = provider.estimate && !missing ? JSON.stringify([type, provider.id, values.value]) : '';
    if (key && !prices.has(key)) {
      prices.set(key, '');
      void providers.estimate(type, provider.id, values.value).then((c) => {
        if (prices.size > 200) {
          prices.clear();
        }
        prices.set(key, c ? money(c) : '');
        sdk.invalidate();
      });
    }
    b.Button('go', {
      label:
        t.output === 'image' || t.output === 'video' || t.output === 'audio'
          ? t.source
            ? 'Apply'
            : 'Generate'
          : 'Start',
      icon: 'spark',
      color: 'accent',
      isDisabled: !!missing,
      tooltip: missing,
      onClick: async () => {
        if (!(await sdk.consent.download(type, provider))) {
          return;
        }
        const g = await generator.start(type, input(), { provider: provider.id });
        pinned.setValue(null);
        g.done.then(
          (d) => finished(type, d),
          (e) => {
            if (g.clip === null) {
              report(sdk, e);
            }
          },
        );
      },
    });
    if (key && prices.get(key)) {
      b.Text('price', { content: `About ${prices.get(key)}`, align: 'center' });
    }
    b.View('jobs', { component: Jobs });
  });
  // --- on a clip ---
  ui.registerComponent('ly.img.inspector.generated', ({ builder: b }) => {
    const [clip, other] = B.findAllSelected();
    if (clip === undefined || other !== undefined) {
      return;
    }
    // Cutting out has its own button and its own line among the layers.
    if (
      engine.runtime.evaluator.still &&
      [generator.active.get(clip)?.job.type, generator.provenance(clip)?.type].includes('background-removal')
    ) {
      return;
    }
    const active = generator.active.get(clip);
    const pending = generator.pending(clip);
    const made = generator.provenance(clip);
    const info = made ?? pending;
    const kind = generator.kind(clip);
    const offers = types().filter(
      (t) =>
        t.source &&
        kind !== null &&
        !cutoutAlone(sdk, t.id) &&
        [t.inputs[t.source]?.accept ?? []].flat().includes(kind),
    );
    if (active) {
      b.Section('generating', {
        title: 'Generating',
        children: () => {
          b.Spinner('busy', {
            label:
              active.job.message ??
              (active.job.progress
                ? `${Math.round(active.job.progress * 100)}%`
                : active.job.status === 'waiting'
                  ? 'Waiting its turn'
                  : 'Working'),
          });
          b.Button('cancel', { label: 'Cancel', onClick: () => active.job.cancel() });
        },
      });
      return;
    }
    if (info) {
      b.Section('generated', {
        title: pending ? 'Didn’t finish' : 'Generated',
        children: () => {
          const prompt = info.input.prompt ?? info.input.text;
          const connected = providers.list(info.type).some((p) => p.id === info.provider);
          const failed = providers.jobs.find(
            (j) =>
              j.error &&
              j.type === info.type &&
              pending &&
              JSON.stringify(j.input.prompt) === JSON.stringify(info.input.prompt),
          );
          if (failed) {
            b.Text('why', { content: failed.error!.message });
          }
          b.Text('how', {
            content: [
              modelType(info.type).label,
              providers.list(info.type).find((p) => p.id === info.provider)?.label ?? info.provider,
              made?.cost ? money(made.cost) : '',
            ]
              .filter(Boolean)
              .join(', '),
          });
          if (typeof prompt === 'string') {
            const edited = ui.getGlobalStateValue<{ clip: Id; text: string } | null>(
              'nle.generate.prompt',
              null,
            );
            const text = edited?.clip === clip ? edited.text : prompt;
            b.TextArea('prompt', {
              inputLabel: 'Prompt',
              value: text,
              setValue: (v) => ui.setGlobalStateValue('nle.generate.prompt', { clip, text: v }),
            });
          }
          b.Button('again', {
            label: pending ? 'Try again' : 'Make another version',
            icon: 'spark',
            isDisabled: !connected,
            tooltip: connected ? undefined : 'The model that made this isn’t connected',
            onClick: async () => {
              const e = ui.getGlobalStateValue<{ clip: Id; text: string } | null>(
                'nle.generate.prompt',
                null,
              );
              const change =
                e?.clip === clip ? { [info.input.prompt !== undefined ? 'prompt' : 'text']: e.text } : {};
              (await generator.again(clip, change)).done.catch((x) => report(sdk, x));
            },
          });
          if (made?.original) {
            b.Button('restore', {
              label: 'Put the earlier one back',
              icon: 'undo',
              onClick: () => generator.restore(clip),
            });
          }
        },
      });
    }
    if (offers.length && !pending) {
      b.Section('models', {
        title: 'Change with a model',
        collapsed: !made,
        children: () =>
          b.Select('offer', {
            value: '',
            tooltip: 'Change with a model',
            values: [
              { id: '', label: 'Choose…' },
              ...offers.map((t) => ({ id: t.id, label: t.label, group: t.group })),
            ],
            setValue: (v) => {
              if (v) {
                openGenerate(v as string, clip);
              }
            },
          }),
      });
    }
  });
  sdk.commands.register({
    id: 'model.generate',
    title: 'Generate with a model',
    category: 'model',
    hidden: true,
    description:
      'Runs a connected model and waits for it. Media inputs take a clip id, "frame" or an address.',
    params: {
      type: { type: 'string' },
      provider: { type: 'string' },
      input: { type: 'object' },
      at: { type: 'number', minimum: 0 },
    },
    required: ['type', 'input'],
    run: async ({ type, provider, input, at }, { signal }) =>
      (await (await generator.start(type, input, { provider, at, signal })).done).clips,
  });
}
