/** Shaders of a project's own: their shelf, and the panel to write them in. */
import type { CompleteAssetResult } from '../../scene/api/asset';
import { EngineError } from '../../core/errors';
import { kindsOf, type ShaderKind } from '../../scene/effects/shaders';
import type { DesignBlockId } from '../../scene/document/types';
import type { InputField, InputSchema } from '../../core/schema/fields';
import type { Mixframe } from '../../editor/sdk';

type Id = DesignBlockId;
export const SHADER_SHELF: Record<ShaderKind, string> = {
  effect: 'nle.shaders',
  transition: 'nle.shaders.cut',
};
const n = (d: number, minimum: number, maximum: number): InputField => ({
  type: 'number',
  default: d,
  minimum,
  maximum,
});
export const EXAMPLES: Record<
  ShaderKind,
  { id: string; label: string; code: string; settings?: InputSchema }[]
> = {
  effect: [
    {
      id: 'tint',
      label: 'Tint',
      settings: { amount: n(0.5, 0, 1), tint: { type: 'string', format: 'color', default: '#ff8a3c' } },
      code: `uniform float amount;
uniform vec4 tint;

void mainImage(out vec4 color, in vec2 at) {
  vec2 uv = at / iResolution.xy;
  vec4 c = texture(iChannel0, uv);
  float light = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  color = vec4(mix(c.rgb, tint.rgb * light * 1.6, amount), c.a);
}`,
    },
    {
      id: 'wave',
      label: 'Wave',
      settings: { height: n(0.02, 0, 0.1), waves: n(6, 1, 30), speed: n(1, 0, 5) },
      code: `uniform float height;
uniform float waves;
uniform float speed;

void mainImage(out vec4 color, in vec2 at) {
  vec2 uv = at / iResolution.xy;
  uv.y += sin(uv.x * waves * 6.2832 + iTime * speed * 3.0) * height;
  color = texture(iChannel0, uv);
}`,
    },
    {
      id: 'split',
      label: 'Color offset',
      settings: {
        distance: n(0.006, 0, 0.05),
        direction: { type: 'string', enum: ['sideways', 'outward'], default: 'sideways' },
      },
      code: `uniform float distance;
uniform int direction;

void mainImage(out vec4 color, in vec2 at) {
  vec2 uv = at / iResolution.xy;
  vec2 d = direction == 0 ? vec2(distance, 0.0) : (uv - 0.5) * distance * 2.0;
  vec4 c = texture(iChannel0, uv);
  color = vec4(texture(iChannel0, uv + d).r, c.g, texture(iChannel0, uv - d).b, c.a);
}`,
    },
    {
      id: 'picture',
      label: 'Blend with a picture',
      settings: {
        amount: n(0.5, 0, 1),
        mode: { type: 'string', enum: ['multiply', 'screen'], default: 'multiply' },
        overlay: { type: 'media', accept: 'image' },
      },
      code: `uniform float amount;
uniform int mode;
uniform sampler2D overlay;

void mainImage(out vec4 color, in vec2 at) {
  vec2 uv = at / iResolution.xy;
  vec4 c = texture(iChannel0, uv);
  vec4 o = texture(overlay, uv);
  vec3 blend = mode == 0 ? c.rgb * o.rgb : 1.0 - (1.0 - c.rgb) * (1.0 - o.rgb);
  color = vec4(mix(c.rgb, blend, amount * o.a), c.a);
}`,
    },
  ],
  transition: [
    {
      id: 'soft',
      label: 'Soft wipe',
      settings: { softness: n(0.15, 0.01, 0.5) },
      code: `uniform float softness;

void mainImage(out vec4 color, in vec2 at) {
  vec2 uv = at / iResolution.xy;
  vec4 before = texture(iChannel0, uv);
  vec4 after = texture(iChannel1, uv);
  float edge = iProgress * (1.0 + softness);
  color = mix(after, before, smoothstep(edge - softness, edge, uv.x));
}`,
    },
    {
      id: 'circle',
      label: 'Circle',
      settings: { softness: n(0.05, 0.001, 0.5) },
      code: `uniform float softness;

void mainImage(out vec4 color, in vec2 at) {
  vec2 uv = at / iResolution.xy;
  float far = length((uv - 0.5) * iResolution.xy) / length(iResolution.xy * 0.5);
  float edge = iProgress * (1.0 + softness);
  color = mix(texture(iChannel1, uv), texture(iChannel0, uv), smoothstep(edge - softness, edge, far));
}`,
    },
  ],
};

export function editShader(sdk: Mixframe, id: string): void {
  sdk.ui.setGlobalStateValue('nle.shader', id);
  sdk.ui.openPanel('nle.panel.shader', { position: 'left', payload: { title: 'Shader' } });
}
/** Put a program on the selected clips. */
export function useShader(sdk: Mixframe, id: string, kind: ShaderKind): void {
  const B = sdk.engine.block;
  const ids = B.findAllSelected().filter((x) =>
    kind === 'effect' ? B.supportsEffects(x) : /\/(graphic|text|group)$/.test(B.getType(x)),
  );
  if (!ids.length) {
    throw new EngineError(
      `Select a clip first, then pick ${kind === 'effect' ? 'an effect' : 'a transition'}`,
    );
  }
  sdk.edits.shaders.use(id, ids, kind);
}
/** A new one from the first example, on the selected clips, with its code open. */
export function newShader(sdk: Mixframe, kind: ShaderKind): string {
  const { shaders } = sdk.edits;
  const n = shaders.list().length + 1;
  const id = shaders.write({
    code: EXAMPLES[kind][0]!.code,
    settings: EXAMPLES[kind][0]!.settings,
    label: `${sdk.i18n.translate(kind === 'effect' ? 'My effect' : 'My transition')} ${n}`,
    kind,
  });
  try {
    useShader(sdk, id, kind);
  } catch (e) {
    shaders.remove(id);
    throw e;
  }
  sdk.engine.editor.addUndoStep();
  editShader(sdk, id);
  return id;
}
/** Pictures a shader asks for. */
export async function pickShaderImage(sdk: Mixframe, block: Id, property: string): Promise<void> {
  const [file] = await sdk.utils.pickFiles('image/*', false);
  if (!file) {
    return;
  }
  const d = await sdk.utils.store(file);
  sdk.engine.block.setString(block, property, sdk.engine.editor.getAbsoluteURI(d.meta!.uri!));
  sdk.engine.editor.addUndoStep();
}
export function addShaderShelves(sdk: Mixframe): () => void {
  const { engine, edits: E } = sdk;
  const off: (() => void)[] = [];
  for (const kind of ['effect', 'transition'] as const) {
    engine.asset.addSource({
      id: SHADER_SHELF[kind],
      findAssets: async ({ query = '', page = 0 }) => {
        const mine = E.shaders
          .list()
          .filter((p) => kindsOf(p.definition).includes(kind))
          .map((p) => ({
            id: p.id,
            label: p.label,
            meta: { kind },
            payload: { shader: p.id, art: { class: 'script' } },
          }));
        const all = [
          ...mine,
          { id: '+', label: 'Write a shader…', meta: { kind }, payload: { art: { class: 'script new' } } },
        ].filter((a) => a.label.toLowerCase().includes(query.toLowerCase()));
        return {
          assets: all as unknown as CompleteAssetResult[],
          currentPage: page,
          nextPage: undefined,
          total: all.length,
        };
      },
      applyAsset: async (a) => {
        if (a.id === '+') {
          newShader(sdk, kind);
        } else {
          useShader(sdk, a.id, kind);
        }
        return undefined;
      },
    });
  }
  let was = '';
  const look = (): void => {
    const now = E.shaders
      .list()
      .map((p) => `${p.id}:${p.label}`)
      .join('|');
    if (now === was) {
      return;
    }
    was = now;
    for (const s of Object.values(SHADER_SHELF)) {
      engine.asset.assetSourceContentsChanged(s);
    }
  };
  let timer = 0;
  off.push(
    engine.store.on('change', () => {
      clearTimeout(timer);
      timer = window.setTimeout(look, 200);
    }),
    () => clearTimeout(timer),
  );
  return () => {
    for (const f of off) {
      f();
    }
  };
}
