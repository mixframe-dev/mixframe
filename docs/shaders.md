# Shaders of your own

An effect or a transition written in GLSL, inside a project. People write them in the Shader panel (Effects, "Write a shader…", in Advanced), the assistant writes them with `shader.write`, and your code adds them through the engine. They are compiled before they are taken, so a mistake is an error with its line and never a broken picture.

Every clip that runs a shader carries it along: copies, templates, saved clips and exports on a server work without setting anything up.

To ship an effect with your product for every project, use a [plugin](plugins.md) instead.

## Writing one

```js
import { z } from 'zod';
import { colorInput, mediaInput } from '@mixframe/sdk';

shaders.write({
  label: 'Warm',
  settings: z.object({
    amount: z.number().min(0).max(1).default(0.5),
    tint: colorInput().default('#ff8a3c'),
    mode: z.enum(['multiply', 'screen']),
    overlay: mediaInput('image').optional(),
  }),
  code: `
    void mainImage(out vec4 color, in vec2 at) {
      vec2 uv = at / iResolution.xy;
      vec4 c = texture(iChannel0, uv);
      color = vec4(mix(c.rgb, tint.rgb, amount), c.a);
    }`,
});
```

| In the code | What it is |
| --- | --- |
| `at` | The pixel, from the bottom left of the clip |
| `iResolution` | The clip's size in pixels |
| `iTime`, `iFrame`, `iTimeDelta`, `iFrameRate` | Time since the clip's start |
| `iChannel0` | The clip. In a transition, the clip that goes |
| `iChannel1` | In a transition, the clip that comes |
| `iProgress` | In a transition, from 0 to 1 |
| `iChannelResolution[4]` | Size of each channel |

### Controls

`settings` is a schema, the same three ways [a model's inputs](models.md) are: a Zod object, a JSON Schema, or plain fields. Each one is a uniform with that name, a control in the inspector and a property of the effect. Numbers and colors can be keyframed.

| Zod | JSON Schema | GLSL |
| --- | --- | --- |
| `z.number().min(0).max(1)` | `number` with `minimum`, `maximum` | `float` |
| `z.int()` | `integer` | `int` |
| `z.boolean()` | `boolean` | `bool` |
| `z.enum(['soft', 'hard'])` | `string` with `enum` | `int`, 0 for the first |
| `colorInput()` | `string` with `format: 'color'` | `vec4` |
| `mediaInput('image')` | `string` with `contentMediaType: 'image/*'` | `sampler2D` |

`.default(…)` and `.meta({ title, step })` set the rest. The code can declare its uniforms or leave that out. A uniform the schema doesn't mention gets a plain control, so pasted code works too. In the panel the ranges, names and defaults are set below the code. A project keeps the settings as plain data and never as JavaScript.

Colors come without alpha multiplied into them, and go back the same way. Code that leaves alpha alone is opaque. A shader sees the clip upright and whole, however it is moved, turned or cut off by the frame.

Most code from shader sites runs as it is. So do transitions written as `vec4 transition(vec2 uv)` with `getFromColor` and `getToColor`; the `= 0.3` they put in a comment after a uniform is taken as its default. Mouse, keyboard, sound and a pass that reads its own previous frame are not there. `iMouse` is always 0.

## From code

```js
const { shaders } = cesdk.engine.edits;            // or edits, on the editor
const id = shaders.write({ label: 'Warm', settings, code });  // compiles, or throws with the line
shaders.use(id, [clip]);                            // returns the effect
shaders.write({ id, code: better });                // changes it everywhere; settings and their values stay
```

`list`, `get`, `users`, `remove` and `typeOf` do what they say. `ui: { features: { shaders: false } }` takes the panel and the shelf away.

### Several passes

The engine's own calls take a full definition, with up to four channels a pass:

```js
const { block } = cesdk.engine;
block.registerCustomShaderProgram('trails', {
  commonSource: 'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }',
  passes: [
    { name: 'Small', source: small, width: 480, height: 270, channels: [{ source: 'effect-input' }] },
    { name: 'Image', source: image, channels: [{ source: 'effect-input' }, { source: 'currentPass', name: 'Small', filter: 'linear', wrap: 'clamp' }] },
  ],
  parameters: [{ name: 'strength', type: 'float', defaultValue: 0.5, minimum: 0, maximum: 1 }],
});
const effect = block.createEffect('custom_shader');
block.setCustomShaderProgram(effect, 'trails');
block.setFloat(effect, 'effect/custom_shader/parameter/float/strength', 0.8);
block.appendEffect(clip, effect);
```

A channel reads `effect-input`, `transition-outgoing`, `transition-incoming`, `currentPass` (an earlier pass by name) or `input` (an image given with `setCustomShaderInputs`). Buffers keep 16 bits a channel, or 32 with `format: 'rgba32f'`, where the machine can. The last pass is the picture. Transitions use `createTransition('custom-shader')`.
