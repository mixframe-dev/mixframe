/**
 * The plugin kit. A plugin says what it needs, gets only that, and everything it adds is taken away
 * with it. This keeps honest plugins tidy; it is not a sandbox, so load only code you trust.
 */
import type { CustomTool } from '../scene/agent/tools';
import type { SceneCommand as Command } from '../scene/command-context';
import type { CreativeEngine } from '../engine/creative-engine';
import type { AssetSource } from '../scene/api/asset';
import {
  checkEffect,
  type CustomAnimation,
  type CustomEffect,
  type CustomTransition,
  registerAnimation,
  registerEffect,
  registerTransition,
  unregister,
} from '../scene/effects/custom-effects';
import type { Unsubscribe } from '../scene/document/types';
import type { InputSchema } from '../core/schema/fields';
import { defaultsOf } from '../core/schema/fields';
import type { Provider, ProviderMap } from '../ai/providers';
import { fromZod, isZod, type ZodInputs } from '../core/schema/zod';
import { defineModelType, type ModelTypeDefinition } from '../ai/model-types';
import type { Mixframe } from './sdk';
import type { Shortcut } from './api/shortcuts';
import type {
  AssetLibraryEntry,
  BuilderRenderFunction,
  EditorPlugin,
  InsertLocation,
  Matcher,
  OrderComponent,
  PanelOptions,
  SlotContent,
  UIArea,
} from './api/types';

export type Permission =
  'document' | 'commands' | 'providers' | 'effects' | 'assets' | 'files' | 'ui' | 'agent';
export interface Importer {
  id: string;
  label?: string;
  /** Such as `['.edl', 'text/csv']`. */
  accept: string[];
  run(file: File): unknown;
}
export interface Exporter {
  id: string;
  label: string;
  /** Return a file to download it, or nothing if you handled it. */
  run(context: { signal: AbortSignal; progress(value: number): void }): Promise<File | void> | File | void;
}
export interface PluginContext {
  /** Needs `document`. */
  engine: CreativeEngine;
  /** Needs `commands`. */
  commands: {
    register(c: Command | Command[]): void;
    run(id: string, params?: Record<string, unknown>): Promise<any>;
  };
  /** Needs `providers`. */
  providers: {
    register(type: string | ProviderMap, p?: Provider | Provider[]): void;
    defineType(t: ModelTypeDefinition): void;
  };
  /** Needs `effects`. */
  effects: {
    effect(e: CustomEffect): void;
    transition(t: CustomTransition): void;
    animation(a: CustomAnimation): void;
  };
  /** Needs `assets`. */
  assets: { source(s: AssetSource, entry?: Partial<AssetLibraryEntry>): void };
  /** Needs `files`. */
  files: { importer(i: Importer): void; exporter(e: Exporter): void };
  /** Needs `ui`. */
  ui: {
    component(id: string, render: BuilderRenderFunction): void;
    panel(
      id: string,
      render: BuilderRenderFunction,
      options?: PanelOptions & { /** Adds a dock button. */ dock?: { label: string; icon?: string } },
    ): void;
    insert(area: UIArea, component: string | OrderComponent, near?: Matcher, location?: InsertLocation): void;
    slot(name: string, content: SlotContent | NonNullable<SlotContent['mount']>): void;
    shortcut(s: Shortcut): void;
    styles(css: string): void;
    notify: Mixframe['ui']['showNotification'];
    open(id: string, o?: PanelOptions): void;
  };
  /** Needs `agent`. */
  agent: { tool(t: CustomTool): void };
  settings: {
    get<T = any>(key: string): T;
    set(key: string, value: unknown): void;
    onChange(fn: (values: Record<string, unknown>) => void): void;
  };
  /** Runs when the plugin is removed, for anything not registered through this context. */
  onDispose(fn: () => void): void;
}
export interface PluginDefinition {
  name: string;
  version: string;
  description?: string;
  permissions?: Permission[];
  /** Shown as a form in the Plugins panel and kept with the person's browser. */
  settings?: InputSchema | ZodInputs;
  setup(context: PluginContext): void | (() => void) | Promise<void | (() => void)>;
}
export interface Plugin extends EditorPlugin {
  definition: PluginDefinition;
}
const store = {
  get(name: string): Record<string, unknown> {
    try {
      return JSON.parse(localStorage.getItem(`mixframe:${name}`) ?? '{}');
    } catch {
      return {};
    }
  },
  set(name: string, v: object): void {
    try {
      localStorage.setItem(`mixframe:${name}`, JSON.stringify(v));
    } catch {
      /* Private windows: settings last for this visit. */
    }
  },
};

/** Live settings of loaded plugins, for the interface. */
export interface PluginSettings {
  schema: InputSchema;
  values: Record<string, unknown>;
  set(key: string, value: unknown): void;
}

export function definePlugin(definition: PluginDefinition): Plugin {
  const { name, version } = definition;
  let off: Unsubscribe[] = [];
  const dispose = (): void => {
    for (const f of off.reverse()) {
      try {
        f();
      } catch (e) {
        console.error(`${name} did not clean up`, e);
      }
    }
    off = [];
  };
  return {
    name,
    version,
    definition,
    dispose,
    async initialize({ cesdk }) {
      const sdk = cesdk;
      if (!sdk) {
        throw new TypeError(`${name} needs the editor, not only the engine`);
      }
      const allowed = new Set(definition.permissions ?? []);
      const listeners = new Set<(v: Record<string, unknown>) => void>();
      const schema = isZod(definition.settings)
        ? fromZod(definition.settings, `${name}'s settings`).inputs
        : (definition.settings ?? {});
      const values: Record<string, unknown> = { ...defaultsOf(schema), ...store.get(name) };
      const own = (id: string): void => {
        if (sdk.commands.has(id)) {
          throw new TypeError(`${name}: a command called "${id}" already exists`);
        }
      };
      const change = (key: string, value: unknown): void => {
        values[key] = value;
        store.set(name, values);
        for (const f of listeners) {
          f({ ...values });
        }
        sdk.invalidate();
      };
      if (definition.settings) {
        sdk.pluginSettings.set(name, { schema, values, set: change });
        off.push(() => sdk.pluginSettings.delete(name));
      }
      const parts: Record<Permission, unknown> = {
        document: sdk.engine,
        commands: {
          register: (c: Command | Command[]) => {
            for (const x of [c].flat()) {
              own(x.id);
            }
            off.push(sdk.commands.register(c));
          },
          run: (id: string, p?: Record<string, unknown>) => sdk.commands.run(id, p),
        },
        providers: {
          register: (t: string | ProviderMap, p?: Provider | Provider[]) => {
            off.push(sdk.providers.register(t, p));
          },
          defineType: defineModelType,
        },
        effects: {
          effect: (e: CustomEffect) => {
            const t = registerEffect(e);
            off.push(() => unregister(t));
            checkEffect(t);
            off.push(
              sdk.shelve('ly.img.effect', {
                id: `plugin-${e.id}`,
                label: { en: e.label },
                groups: [e.group ?? name],
                meta: { kind: 'effect' },
                payload: { effects: [[e.id, {}]], art: {} },
              }),
            );
          },
          transition: (e: CustomTransition) => {
            const t = registerTransition(e);
            off.push(
              () => unregister(t),
              sdk.shelve('ly.img.transition', {
                id: `plugin-${e.id}`,
                label: { en: e.label },
                meta: { kind: 'transition' },
                payload: { transition: e.id },
              }),
            );
          },
          animation: (e: CustomAnimation) => {
            const t = registerAnimation(e);
            off.push(() => unregister(t));
            for (const when of e.kind === 'loop' ? ['loop'] : ['in', 'out']) {
              off.push(
                sdk.shelve('ly.img.animation', {
                  id: `plugin-${when}-${e.id}`,
                  label: { en: e.label },
                  groups: [{ in: 'In', out: 'Out', loop: 'Loop' }[when]!],
                  meta: { kind: 'animation' },
                  payload: { when, type: e.id, props: {} },
                }),
              );
            }
          },
        },
        assets: {
          source: (s: AssetSource, entry?: Partial<AssetLibraryEntry>) => {
            sdk.engine.asset.addSource(s);
            off.push(() => sdk.engine.asset.removeSource(s.id));
            if (entry) {
              const id = entry.id ?? s.id;
              sdk.ui.addAssetLibraryEntry({ title: id, icon: 'media', ...entry, id, sourceIds: [s.id] });
              off.push(() => sdk.ui.removeAssetLibraryEntry(id));
              dock({
                id: 'ly.img.assetLibrary.dock',
                key: id,
                label: typeof entry.title === 'string' ? entry.title : id,
                icon: entry.icon ?? 'media',
                entries: [id],
              });
            }
          },
        },
        files: {
          importer: (i: Importer) => {
            sdk.importers.push(i);
            off.push(() => void sdk.importers.splice(sdk.importers.indexOf(i), 1));
          },
          exporter: (e: Exporter) => {
            sdk.exporters.push(e);
            off.push(() => void sdk.exporters.splice(sdk.exporters.indexOf(e), 1));
          },
        },
        ui: {
          component: (id: string, r: BuilderRenderFunction) => {
            sdk.ui.registerComponent(id, r);
            off.push(() => void sdk.ui.components.delete(id));
          },
          panel: (
            id: string,
            r: BuilderRenderFunction,
            o: PanelOptions & { dock?: { label: string; icon?: string } } = {},
          ) => {
            sdk.ui.registerPanel(id, r);
            off.push(() => {
              sdk.ui.closePanel(id);
              sdk.ui.panelRenderers.delete(id);
            });
            if (o.dock) {
              const { dock: d, ...options } = o;
              dock({
                id: 'nle.panel.dock',
                key: id,
                panel: id,
                options: { position: 'left', ...options, payload: { title: d.label, ...options.payload } },
                label: d.label,
                icon: d.icon ?? 'plugin',
              });
            }
          },
          insert: (
            area: UIArea,
            c: string | OrderComponent,
            near: Matcher = 'last',
            location: InsertLocation = 'after',
          ) => {
            const id = typeof c === 'string' ? c : c.id;
            const before = sdk.ui.getComponentOrder({ in: area }).length;
            if (before) {
              sdk.ui.insertOrderComponent(
                { in: area, [location === 'before' ? 'before' : 'after']: near },
                c,
              );
            } else {
              sdk.ui.setComponentOrder({ in: area }, [c]);
            }
            off.push(() => void sdk.ui.removeOrderComponent({ in: area, match: (x) => x.id === id }));
          },
          slot: (n: string, c: SlotContent | NonNullable<SlotContent['mount']>) => {
            off.push(sdk.ui.setSlot(n, c));
          },
          shortcut: (s: Shortcut) => {
            off.push(sdk.shortcuts.set(s));
          },
          styles: (css: string) => {
            off.push(sdk.addStyles(css));
          },
          notify: sdk.ui.showNotification.bind(sdk.ui),
          open: sdk.ui.openPanel.bind(sdk.ui),
        },
        agent: {
          tool: (t: CustomTool) => {
            if (sdk.tools.tools.some((x) => x.name === t.name)) {
              throw new TypeError(`${name}: a tool called "${t.name}" already exists`);
            }
            sdk.tools.custom.set(t.name, t);
            off.push(() => void sdk.tools.custom.delete(t.name));
          },
        },
      };
      function dock(c: OrderComponent): void {
        sdk!.ui.insertOrderComponent({ in: 'ly.img.dock', position: 'end' }, c);
        off.push(
          () => void sdk!.ui.removeOrderComponent({ in: 'ly.img.dock', match: (x) => x.key === c.key }),
        );
      }
      const NAMES: Record<string, Permission> = {
        engine: 'document',
        commands: 'commands',
        providers: 'providers',
        effects: 'effects',
        assets: 'assets',
        files: 'files',
        ui: 'ui',
        agent: 'agent',
      };
      const context = {
        settings: {
          get: (k: string) => values[k],
          set: change,
          onChange: (f: (v: Record<string, unknown>) => void) => {
            listeners.add(f);
          },
        },
        onDispose: (f: () => void) => {
          off.push(f);
        },
      } as unknown as PluginContext;
      for (const [key, permission] of Object.entries(NAMES)) {
        Object.defineProperty(context, key, {
          enumerable: true,
          get() {
            if (!allowed.has(permission)) {
              throw new TypeError(
                `${name} uses ${key}, so it has to list "${permission}" in its permissions`,
              );
            }
            return parts[permission];
          },
        });
      }
      try {
        const end = await definition.setup(context);
        if (typeof end === 'function') {
          off.push(end);
        }
      } catch (e) {
        dispose();
        throw e;
      }
    },
  };
}
