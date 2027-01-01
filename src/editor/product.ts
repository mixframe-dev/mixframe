import type { Purpose } from '../ai/services/cloud';
import type { EditorFeature } from './feature';
import type { Mixframe } from './sdk';
import type { KeySet } from './state/keymap';
import type { Feature, Preset } from './state/presets';

export interface BlankSize {
  width?: number;
  height?: number;
}

/** An editor for one kind of work: which features it has, and where they are when it opens. */
export interface EditorProduct {
  id: string;
  features: readonly EditorFeature[];
  arrange(sdk: Mixframe): void;
  /** Makes an empty document. */
  blank(sdk: Mixframe, size?: BlankSize): Promise<unknown>;
  /** What this kind of work needs of the feature list, and the simplest mode that has it. Default: all of it. */
  switches?: Partial<Record<Feature, Level>>;
  /** One line about each mode. */
  modes?: Record<Preset, string>;
  /** The kinds of files people add. Default: all. */
  media?: readonly ('image' | 'video' | 'audio')[];
  /** What connected services are for. Default: everything. */
  purposes?: Purpose[];
  /** Keys to choose from. Default: those of video editors. */
  keys?: KeySet;
  /** Says a text in the words of this kind of work, such as "layer" for "clip". */
  phrase?(text: string): string;
}

/** 0 to 2: Simple, Standard and Pro. 3: only when the host turns it on. */
export type Level = 0 | 1 | 2 | 3;
