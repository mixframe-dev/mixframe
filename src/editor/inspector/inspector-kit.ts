import { perEditor } from '../per-editor';
import type { Builder } from '../components/builder';
import { type PropertyOptions, propertyControl } from './property-control';
import type { RenderContext } from '../api/types';
import type { DesignBlockId } from '../../scene/document/types';
import { isShader } from '../../scene/effects/shaders';

type Id = DesignBlockId;

export type Prop = (id: Id, property: string, o?: PropertyOptions) => void;
/** What inspector of several features share. */
export const inspectorKit = perEditor((sdk) => {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  const one = (): Id | null => {
    const s = B.findAllSelected();
    return s.length === 1 ? s[0]! : null;
  };
  const kind = (id: Id): string => B.getType(id).split('/').pop()!;
  const fits = new Map<string, (id: Id) => boolean>();
  /** What a template must leave open for a section to show to whoever fills it in. */
  const NEEDS: Record<string, string[]> = {
    generated: ['fill/change'],
    caption: ['text/character'],
    spoken: ['text/character'],
    text: ['text/edit', 'text/character'],
    media: ['audio/change', 'timeline/change'],
    sound: ['audio/change'],
    ducking: ['audio/change'],
    transform: ['layer/move', 'layer/resize'],
    crop: ['layer/crop'],
    fill: ['fill/change'],
    shape: ['shape/change'],
    stroke: ['stroke/change'],
    shadow: ['appearance/shadow'],
    color: ['appearance/adjustments'],
    layer: ['appearance/adjustments'],
    masks: ['layer/clipping'],
    matte: ['layer/clipping'],
    animation: ['appearance/animation'],
    letters: ['appearance/animation'],
    motionBlur: ['appearance/blur'],
    effects: ['appearance/effect'],
    modifiers: ['appearance/animation'],
    transition: ['appearance/animation'],
  };
  const section = (
    name: string,
    fit: (id: Id) => boolean,
    draw: (b: Builder, id: Id, p: Prop, c: RenderContext) => void,
  ): void => {
    const applies = (id: Id): boolean =>
      fit(id) &&
      (!NEEDS[name] ||
        engine.editor.getRole() === 'Creator' ||
        NEEDS[name].some((s) => B.isAllowedByScope(id, s)));
    fits.set(`ly.img.inspector.${name}`, applies);
    ui.registerComponent(`ly.img.inspector.${name}`, (c) => {
      const id = one();
      if (id !== null && applies(id)) {
        draw(c.builder, id, (i, k, o) => propertyControl(sdk, c.builder, i, k, o), c);
      }
    });
  };
  /** Settings most people never need: in view when advanced, folded away by default, gone in minimal. */
  const more = (b: Builder, name: string, draw: () => void): void => {
    if (ui.level === 2) {
      draw();
    } else if (ui.level === 1) {
      b.Section(`${name}.more`, {
        title:
          (
            {
              text: 'Spacing and background',
              playback: 'More playback',
              transform: 'Position and blending',
            } as Record<string, string>
          )[name] ?? 'More',
        collapsed: true,
        children: draw,
      });
    }
  };
  const visual = (id: Id): boolean => ['graphic', 'text', 'group'].includes(kind(id));
  const graphic = (id: Id): boolean => kind(id) === 'graphic';
  const mediaFill = (id: Id): boolean => {
    const f = graphic(id) ? B.getFill(id) : null;
    return f !== null && /fill\/(image|video|lottie)$/.test(B.getType(f));
  };
  const codeButton = (b: Builder, part: Id): void => {
    const p = isShader(B.getType(part).slice(13)) ? E.shaders.programOf(part) : '';
    if (p && ui.hasFeature('shaders')) {
      b.Button(`code.${part}`, {
        label: 'Edit the code',
        icon: 'code',
        isActive: ui.isPanelOpen('nle.panel.shader') && ui.getGlobalStateValue('nle.shader', '') === p,
        onClick: () => sdk.actions.run('shader.edit', p),
      });
    }
  };
  return { one, kind, fits, NEEDS, section, more, visual, graphic, mediaFill, codeButton };
});
