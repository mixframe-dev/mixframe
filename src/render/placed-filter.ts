import { Filter, type FilterSystem, type RenderSurface, type Texture } from 'pixi.js';

/**
 * A filter that has to know where on the picture it draws. Pixi says so in `uOutputFrame`, but only to
 * the last filter of a list, and measured from a filter around it. `uPlace.xy` is always right.
 * It lives in a group of resources called `at`.
 */
export class PlacedFilter extends Filter {
  override apply(system: FilterSystem, input: Texture, output: RenderSurface, clear: boolean): void {
    const now = system as unknown as { _activeFilterData?: { bounds: { minX: number; minY: number } } };
    const { minX = 0, minY = 0 } = now._activeFilterData?.bounds ?? {};
    const group = (this.resources as { at: { uniforms: { uPlace: Float32Array } } }).at;
    group.uniforms.uPlace = new Float32Array([minX, minY, 0, 0]);
    super.apply(system, input, output, clear);
  }
}
export const at = (): { uPlace: { value: Float32Array; type: 'vec4<f32>' } } => ({
  uPlace: { value: new Float32Array(4), type: 'vec4<f32>' },
});
