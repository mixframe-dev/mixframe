import type { Component } from 'vue';
import type { AssetResult } from '../scene/api/asset';
import type { CardArt } from './library';
import type { Feature as Switch } from './state/presets';
import type { Mixframe } from './sdk';

/** The places in the window that features fill. Without a feature for it, a place is not there at all. */
export type Region =
  /** Over everything else, before the first project is open. */
  | 'cover'
  /** A column of its own between the library and the picture. */
  | 'left-column'
  /** Above the picture. */
  | 'above-stage'
  /** Left of the picture. */
  | 'beside-stage'
  /** The picture. */
  | 'stage'
  /** Under the picture. */
  | 'under-stage'
  /** What is left of the viewers while their row is folded away. */
  | 'folded-viewers'
  | 'timeline'
  | 'mixer'
  /** The panel on the right, when it is not the inspector. */
  | 'assistant'
  /** A panel on the right that opens and closes by itself, beside or without the inspector. */
  | 'right-column'
  /** Below the inspector, in the same column. */
  | 'under-inspector'
  /** On top: windows, menus, labels that follow the pointer. */
  | 'windows';

export interface RegionPart {
  component: Component;
  /** What to give the component, or null while there is nothing to show. Without it, it is always there. */
  props?(sdk: Mixframe): Record<string, unknown> | null;
  /** Start anew when this changes. */
  key?(props: Record<string, unknown>): string;
  /** For a panel in the right column: its button in the strip at the edge. */
  tab?: {
    id: string;
    label: string;
    icon: string;
    fits(sdk: Mixframe): boolean;
    isOpen(sdk: Mixframe): boolean;
    toggle(sdk: Mixframe): void;
  };
  /** How it comes and goes. Names a transition in the styles. */
  motion?: 'window' | 'menu' | 'curtain';
}

/**
 * What features add to an editor, such as `editor.dialogue`. A feature says what it adds here with
 * `declare module '…/editor/feature' { interface FeatureServices { … } }` and makes it in `services`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface FeatureServices {}

/** Something to do with the pointer. One is in use at a time, starting with `select`. */
export interface EditorTool {
  id: string;
  label: string;
  icon: string;
  /** What it does, for the tooltip. */
  about: string;
  /** Lower comes first. */
  order: number;
  /** The switch in the feature list that brings it. */
  needs?: Switch;
  /** What lies on the picture while it is in use, in place of the usual frames and handles. */
  stage?: Component;
}

/** Where on the page something was let go of. */
export interface DropPoint {
  x: number;
  y: number;
}

/** Opens files of one kind that are dropped on the editor. */
export interface FileOpener {
  accepts(file: File, extension: string): boolean | Promise<boolean>;
  /** Say 'all' when this took care of the files that came along too. */
  open(sdk: Mixframe, file: File, all: readonly File[], at?: DropPoint): Promise<'all' | void>;
}

/** A part of an editor: what it adds to the interface, its actions, its shortcuts and its styles. */
export interface EditorFeature {
  id: string;
  /** For this feature's own elements only. */
  styles?: string;
  /** Made for each editor when first asked for. */
  services?: { [K in keyof FeatureServices]?: (sdk: Mixframe) => FeatureServices[K] };
  regions?: Partial<Record<Region, RegionPart | RegionPart[]>>;
  /** Controls that panels can use by name. */
  controls?: Record<string, Component>;
  /** What has to be connected before a switch in the feature list has any effect. */
  needs?: Partial<
    Record<
      Switch,
      {
        met(sdk: Mixframe): boolean;
        /** Show it all the same, because people can connect what is missing themselves. */
        offered?(sdk: Mixframe): boolean;
      }
    >
  >;
  /** Whether a command has nothing to work with right now, so that lists leave it out. */
  lacks?(sdk: Mixframe, command: string): boolean;
  /** Runs while the editor is made. What it returns runs when the editor goes away. */
  setup?(sdk: Mixframe): void | (() => void);
  /** Runs once the editor is on the page. */
  start?(sdk: Mixframe): Promise<void> | void;
  tools?: readonly EditorTool[];
  opens?: FileOpener[];
  /** How library cards without a thumbnail look, by the kind of asset. */
  cards?: Record<string, (asset: AssetResult) => CardArt>;
  /** Fill the library with what this feature comes with. */
  stock?(sdk: Mixframe): void;
}
