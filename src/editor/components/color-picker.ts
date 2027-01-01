/** Pick a color from the picture, as it is before the effect that asks for it. */
import type { Color, DesignBlockId } from '../../scene/document/types';
import type { Mixframe } from '../sdk';
export interface Picking {
  effect: DesignBlockId;
  take(at: readonly [number, number]): Promise<void>;
  stop(): void;
}
export function pickColor(sdk: Mixframe, effect: DesignBlockId, property: string): void {
  const { engine, ui, edits } = sdk;
  const B = engine.block;
  const now = ui.getGlobalStateValue<Picking | null>('nle.pick', null);
  if (now) {
    now.stop();
    if (now.effect === effect) {
      return;
    }
  }
  const was = B.getBool(effect, 'effect/enabled');
  const root = sdk.root?.shadowRoot;
  B.setBool(effect, 'effect/enabled', false);
  const stop = (): void => {
    window.removeEventListener('keydown', key, true);
    ui.setGlobalStateValue('nle.pick', null);
    if (B.isValid(effect)) {
      B.setBool(effect, 'effect/enabled', was);
    }
  };
  const key = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      stop();
    }
  };
  window.addEventListener('keydown', key, true);
  ui.setGlobalStateValue('nle.pick', {
    effect,
    stop,
    take: async ([x, y]) => {
      const page = edits.page();
      if (page === null) {
        return stop();
      }
      const w = B.getWidth(page);
      const h = B.getHeight(page);
      // The middle of a small patch, so one noisy pixel doesn't decide.
      const c = await new Promise<Color | null>((done) => {
        const off = engine.runtime.watchFrames((picture) => {
          const k = document.createElement('canvas');
          k.width = k.height = 7;
          const g = k.getContext('2d', { willReadFrequently: true })!;
          const s = picture.width / w;
          g.drawImage(picture, x * s - 3.5, y * (picture.height / h) - 3.5, 7, 7, 0, 0, 7, 7);
          const d = g.getImageData(0, 0, 7, 7).data;
          const mid = (o: number): number => {
            const l = Array.from({ length: 49 }, (_, i) => d[i * 4 + o]!).sort((a, b) => a - b);
            return l[24]! / 255;
          };
          setTimeout(() => off(), 0);
          done({ r: mid(0), g: mid(1), b: mid(2), a: 1 });
        });
        setTimeout(() => done(null), 2000);
      });
      stop();
      if (!c || !B.isValid(effect)) {
        return;
      }
      B.setBool(effect, 'effect/enabled', true);
      edits.set(effect, property, c);
      engine.editor.addUndoStep();
    },
  } satisfies Picking);
  root?.querySelector<HTMLElement>('.stage')?.focus?.();
}
