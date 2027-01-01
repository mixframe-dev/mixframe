/** Shapes and rates a sequence can have, and the window that asks for them. */
import type { Mixframe } from '../../editor/sdk';
export const SHAPES: { id: string; label: string; ratio: number }[] = [
  { id: '16:9', label: 'Wide', ratio: 16 / 9 },
  { id: '9:16', label: 'Vertical', ratio: 9 / 16 },
  { id: '1:1', label: 'Square', ratio: 1 },
  { id: '4:5', label: 'Portrait', ratio: 4 / 5 },
  { id: '21:9', label: 'Cinema', ratio: 21 / 9 },
];
export const RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60];
export const shapeOf = (w: number, h: number): string | null =>
  SHAPES.find((s) => Math.abs(w / h / s.ratio - 1) < 0.01)?.id ?? null;
const even = (n: number): number => Math.round(n / 2) * 2;
/** `short` is the shorter side, the number people name a size by. */
export const sizeOf = (ratio: number, short: number): { width: number; height: number } =>
  ratio >= 1
    ? { width: even(short * ratio), height: even(short) }
    : { width: even(short), height: even(short / ratio) };
export interface SequenceWindow {
  mode: 'new' | 'edit' | 'project';
}
/** `new` makes a sequence, `edit` is for the open one, `project` for one about to be made. */
export function sequenceWindow(sdk: Mixframe, mode: SequenceWindow['mode']): void {
  if (mode === 'project' || sdk.ui.hasFeature('frameSize')) {
    sdk.ui.setGlobalStateValue('nle.sequence', { mode } satisfies SequenceWindow);
    return;
  }
  if (mode === 'new') {
    void sdk.commands.run('sequence.create');
  }
}
