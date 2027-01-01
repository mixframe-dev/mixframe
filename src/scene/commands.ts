/** The editing vocabulary. Works without the interface, so an agent on a server has the same words as one in the editor. */
import { CAPTION_MOTIONS } from './captions/captions';
import { contoursOf, CURVES } from './shapes/vector';
import { LABELS } from './media/bins';
import { MARKER_COLORS } from './timeline/markers';
import { threePoint } from './timeline/three-point';
import { duckModeOf, roleOf, soundTracks } from './sound/ducking';
import { SOUND_PRESETS } from '../media/audio/presets';
import { LOOKS } from './effects/color';
import { OPENINGS } from './templates/templates';
import { parseColor } from './document/variables';
import { EngineError } from '../core/errors';
import { isLoop } from './effects/custom-effects';
import { type Attribute, ATTRIBUTES } from './timeline/attributes';
import { kindsOf, settingsOf } from './effects/shaders';
import { toJsonSchema } from '../core/schema/fields';
import { EASINGS, propertiesOf, shortType, TYPES, typesOf } from './document/schema';
import type { DesignBlockId, Keyframe } from './document/types';
import { stillCommands } from './still/commands';
import type { ParamSchema } from '../core/commands';
import type { SceneCommand as Command } from './command-context';
import type { SceneCommandContext as CommandContext } from './command-context';

type Id = DesignBlockId;
const id: ParamSchema = { type: 'integer', description: 'Block id of a clip' };
const ids: ParamSchema = {
  type: 'array',
  items: { type: 'integer' },
  description: 'Clip ids. Default: the selection',
};
const sec = (description: string): ParamSchema => ({ type: 'number', description, minimum: 0 });
const props: ParamSchema = {
  type: 'object',
  description: 'Property values by name; short names such as "intensity" work',
};

/** The clip, or whichever of its parts has the property. */
export function owner({ edits, engine }: CommandContext, clip: Id, property: string): Id {
  const part = edits.parts(clip).find((p) => property in propertiesOf(shortType(engine.block.getType(p))));
  if (part === undefined) {
    const near = edits
      .parts(clip)
      .flatMap((p) => Object.keys(propertiesOf(shortType(engine.block.getType(p)))))
      .filter((k) => k.toLowerCase().includes(property.split('/').pop()!.toLowerCase()));
    throw new EngineError(
      `Clip ${clip} has no property "${property}"${near.length ? `. Close: ${near.slice(0, 8).join(', ')}` : ''}`,
    );
  }
  return part;
}
function assign({ engine }: CommandContext, block: Id, values: Record<string, unknown> = {}): void {
  const type = shortType(engine.block.getType(block));
  for (const [k, v] of Object.entries(values)) {
    const full = [k, `${type}/${k}`, `playback/${k}`].find((x) => x in propertiesOf(type));
    if (!full) {
      throw new EngineError(
        `${type} has no property "${k}". It has: ${Object.keys(propertiesOf(type)).join(', ')}`,
      );
    }
    engine.asset.setAny(block, full, v);
  }
}
export function builtinCommands(): Command[] {
  const clipOf = (c: CommandContext, v: Id): Id => {
    if (!c.engine.block.isValid(v)) {
      throw new EngineError(`There is no clip ${v}`);
    }
    return v;
  };
  const chosen = (c: CommandContext, v?: Id[]): Id[] => {
    const l = v ?? c.engine.block.findAllSelected();
    if (!l.length) {
      throw new EngineError('No clips were given or selected');
    }
    l.forEach((x) => clipOf(c, x));
    return l;
  };
  const place = (c: CommandContext, clip: Id, start: number | undefined, track: Id | undefined): Id => {
    const { block: B } = c.engine;
    const at = start ?? c.edits.now();
    const end = at + B.getDuration(clip);
    const auto = track !== undefined && c.engine.runtime.evaluator.isAutoTrack(track);
    const row =
      track !== undefined && (auto || c.edits.free(track, at, end, clip)) ? track : c.edits.newTrack();
    B.appendChild(row, clip);
    if (!auto) {
      c.edits.startAt(clip, at);
    }
    return clip;
  };
  const page = (c: CommandContext): Id => {
    const p = c.edits.page();
    if (p === null) {
      throw new EngineError('There is no scene');
    }
    return p;
  };
  const some = (c: CommandContext, given?: Record<string, unknown>): boolean | string =>
    (Array.isArray(given?.clips) && given.clips.length > 0) ||
    typeof given?.clip === 'number' ||
    c.engine.block.findAllSelected().length > 0 ||
    'Select a clip first';
  const C = (
    id_: string,
    title: string,
    description: string,
    params: Record<string, ParamSchema>,
    required: string[],
    run: Command['run'],
    more: Partial<Command> = {},
  ): Command => ({
    id: id_,
    title,
    description,
    category: id_.split('.')[0],
    params,
    required,
    run,
    ...more,
  });
  const items = {
    type: 'array',
    items: { type: 'string' },
    description: 'Media addresses, and `sequence:<id>` for sequences',
  } satisfies ParamSchema;
  const marking = {
    color: { type: 'string', enum: Object.keys(MARKER_COLORS) },
    note: { type: 'string' },
    uri: { type: 'string', description: 'A file’s address. Default: the open sequence' },
  } satisfies Record<string, ParamSchema>;
  const media = C(
    'clip.media',
    'Add media',
    'A video, image or sound from an address. Give `length`, `width` and `height` to skip reading the file. Returns its id.',
    {
      uri: { type: 'string' },
      kind: { type: 'string', enum: ['video', 'image', 'audio'] },
      start: sec('Seconds'),
      duration: sec('Seconds to show'),
      from: { ...sec('Where to start in the source'), default: 0 },
      length: sec('Full length of the source'),
      width: { type: 'number' },
      height: { type: 'number' },
      track: { type: 'integer' },
      mode: {
        type: 'string',
        enum: ['insert', 'overwrite'],
        description: 'Insert moves the rest along; overwrite replaces what is there. Default: a free spot',
      },
    },
    ['uri', 'kind'],
    async ({ uri, kind, start, duration, from, length, width, height, track, mode }, c) => {
      const { block: B, runtime } = c.engine;
      const p = page(c);
      const at = start ?? c.edits.now();
      const put = (clip: Id): Id => {
        if (mode) {
          c.edits.cuts.put(clip, at, mode);
          return clip;
        }
        return place(c, clip, at, track);
      };
      if (kind === 'audio') {
        const total = length ?? (await runtime.probe(uri)).duration;
        const a = B.create('audio', true);
        const use = Math.min(duration ?? Infinity, total - from);
        B.setString(a, 'audio/fileURI', uri);
        B.setDouble(a, 'audio/totalDuration', total);
        B.setTrimOffset(a, from);
        B.setTrimLength(a, use);
        B.setDuration(a, use);
        return put(a);
      }
      const known = width && height && (kind === 'image' || length);
      const info = known
        ? { width, height, duration: length ?? 0 }
        : kind === 'video'
          ? await runtime.probe(uri)
          : { ...(await runtime.imageSize(uri)), duration: 0 };
      const g = B.create('graphic', true);
      const f = B.createFill(kind, true);
      const k = Math.min(B.getWidth(p) / info.width, B.getHeight(p) / info.height);
      const use = kind === 'video' ? Math.min(duration ?? Infinity, info.duration - from) : (duration ?? 5);
      B.setString(f, kind === 'video' ? 'fill/video/fileURI' : 'fill/image/imageFileURI', uri);
      if (kind === 'video') {
        B.setDouble(f, 'fill/video/totalDuration', info.duration);
        B.setInt(f, 'fill/video/width', Math.round(info.width));
        B.setInt(f, 'fill/video/height', Math.round(info.height));
        B.setTrimOffset(f, from);
        B.setTrimLength(f, use);
      }
      B.setShape(g, B.createShape('rect', true));
      B.setFill(g, f);
      B.setSize(g, info.width * k, info.height * k);
      B.setKind(g, kind);
      B.setDuration(g, use);
      put(g);
      B.setPosition(g, (B.getWidth(p) - info.width * k) / 2, (B.getHeight(p) - info.height * k) / 2);
      if (kind === 'video' && !known) {
        await c.edits.cuts.separate(g);
      }
      return g;
    },
  );
  const hasCaptions = (c: CommandContext): boolean | string =>
    c.edits.captions.current() !== null || 'There are no captions yet';
  const captionTrack = (c: CommandContext, t?: Id): Id => {
    const x = t ?? c.edits.captions.current();
    if (x === null || !c.edits.captions.tracks().includes(x)) {
      throw new EngineError(t === undefined ? 'There are no captions yet' : `Track ${t} has no captions`);
    }
    return x;
  };
  return [
    ...stillCommands,
    C(
      'track.solo',
      'Solo a track',
      'Shows one video track alone, or plays one audio track alone. Run it again on the same track to put everything back. Returns whether it is alone now.',
      { track: id },
      ['track'],
      ({ track }, c) => ({ alone: c.edits.soloTrack(clipOf(c, track)) }),
    ),
    C(
      'track.add',
      'Add a track',
      'A new empty track. Picture and sound live on separate tracks, video above audio. `magnetic` tracks keep clips back to back.',
      {
        name: { type: 'string' },
        kind: { type: 'string', enum: ['video', 'audio'], default: 'video' },
        magnetic: { type: 'boolean', default: false },
      },
      [],
      ({ name, magnetic, kind }, c) => {
        const t = c.edits.newTrack();
        c.engine.block.setEnum(t, 'track/kind', kind === 'audio' ? 'Audio' : 'Video');
        if (magnetic) {
          c.engine.block.setBool(t, 'track/automaticallyManageBlockOffsets', true);
        }
        if (name) {
          c.engine.block.setName(t, name);
        }
        return t;
      },
    ),
    C(
      'clip.text',
      'Add text',
      'A title at a time. Position defaults to the middle of the frame. Returns its id.',
      {
        text: { type: 'string' },
        start: sec('Seconds'),
        duration: { ...sec('Seconds'), default: 4 },
        size: { type: 'number', description: 'Font size in page pixels' },
        x: { type: 'number' },
        y: { type: 'number' },
        track: { type: 'integer' },
        properties: props,
      },
      ['text'],
      ({ text, start, duration, size, x, y, track, properties }, c) => {
        const { block: B } = c.engine;
        const p = page(c);
        const t = B.create('text', true);
        B.replaceText(t, text);
        B.setFillSolidColor(t, 1, 1, 1, 1);
        B.setTextFontSize(t, size ?? B.getHeight(p) * 0.09);
        B.setDuration(t, duration);
        assign(c, t, properties);
        place(c, t, start, track);
        B.setPosition(
          t,
          x ?? (B.getWidth(p) - B.getFrameWidth(t)) / 2,
          y ?? (B.getHeight(p) - B.getFrameHeight(t)) / 2,
        );
        return t;
      },
    ),
    C(
      'clip.shape',
      'Add a shape',
      'A solid shape. Returns its id.',
      {
        shape: { type: 'string', enum: typesOf('shape').filter((s) => s !== 'vector_path') },
        start: sec('Seconds'),
        duration: { ...sec('Seconds'), default: 4 },
        x: { type: 'number' },
        y: { type: 'number' },
        width: { type: 'number' },
        height: { type: 'number' },
        color: { type: 'object', description: '{r,g,b,a} from 0 to 1' },
        track: { type: 'integer' },
      },
      ['shape'],
      ({ shape, start, duration, x, y, width, height, color, track }, c) => {
        const { block: B } = c.engine;
        const p = page(c);
        const g = B.create('graphic', true);
        const s = Math.min(B.getWidth(p), B.getHeight(p)) * 0.35;
        const w = width ?? s;
        const h = height ?? s;
        B.setShape(g, B.createShape(shape, true));
        B.setFill(g, B.createFill('color', true));
        B.setFillSolidColor(g, color?.r ?? 1, color?.g ?? 1, color?.b ?? 1, color?.a ?? 1);
        B.setSize(g, w, h);
        B.setDuration(g, duration);
        place(c, g, start, track);
        B.setPosition(g, x ?? (B.getWidth(p) - w) / 2, y ?? (B.getHeight(p) - h) / 2);
        return g;
      },
    ),
    media,
    C(
      'clip.move',
      'Move a clip',
      'In time, and to another track if given. Makes a new track when there is no room.',
      { clip: id, start: sec('Seconds'), track: { type: 'integer' } },
      ['clip', 'start'],
      ({ clip, start, track }, c) => {
        const ev = c.engine.runtime.evaluator;
        const d = start - ev.start(clipOf(c, clip));
        const others = c.edits.cuts
          .linked(clip)
          .filter((x) => x !== clip)
          .map((x) => [x, ev.start(x)] as const);
        place(c, clip, start, track ?? c.engine.block.getParent(clip) ?? undefined);
        if (!ev.isAutoTrack(c.engine.block.getParent(clip))) {
          for (const [x, at] of others) {
            if (!ev.isAutoTrack(c.engine.block.getParent(x))) {
              place(c, x, Math.max(0, at + d), c.engine.block.getParent(x) ?? undefined);
            }
          }
        }
        c.edits.tidy();
      },
    ),
    C(
      'clip.trim',
      'Trim a clip',
      'Set where it starts and ends on the timeline, in seconds, keeping the pictures in place. It stops at the next clip and where the footage ends.',
      { clip: id, start: sec('New start'), end: sec('New end') },
      ['clip'],
      ({ clip, start, end }, c) => {
        const ev = c.engine.runtime.evaluator;
        const E = c.edits;
        clipOf(c, clip);
        const all = (edge: 'start' | 'end'): Id[] => [clip, ...E.cuts.partners(clip, edge)];
        if (end !== undefined) {
          const l = all('end');
          const d = Math.min(end - ev.end(clip), ...l.map((x) => Math.max(0, E.room(x).to - ev.end(x))));
          for (const x of l) {
            E.trimEnd(E.capture(x), d);
          }
        }
        if (start !== undefined) {
          const l = all('start');
          const d = Math.max(
            start - ev.start(clip),
            ...l.map((x) => Math.min(0, E.room(x).from - ev.start(x))),
          );
          const stay = ev.isAutoTrack(c.engine.block.getParent(clip));
          for (const x of l) {
            E.trimStart(E.capture(x), d, stay);
          }
        }
        return { start: ev.start(clip), end: ev.end(clip) };
      },
    ),
    C(
      'clip.split',
      'Split a clip',
      'At a time in seconds. Returns the id of the second half.',
      { clip: id, at: sec('Timeline time. Default: the playhead') },
      ['clip'],
      ({ clip, at }, c) => {
        const ev = c.engine.runtime.evaluator;
        const t = at ?? c.edits.now();
        if (t <= ev.start(clipOf(c, clip)) || t >= ev.end(clip)) {
          throw new EngineError('That time is not inside the clip');
        }
        const others = c.edits.cuts
          .linked(clip)
          .filter((x) => x !== clip && t > ev.start(x) + 0.002 && t < ev.end(x) - 0.002);
        const half = c.engine.block.split(clip, t - ev.start(clip));
        for (const x of others) {
          c.engine.block.split(x, t - ev.start(x));
        }
        return half;
      },
    ),
    C(
      'clip.duplicate',
      'Duplicate clips',
      'Returns the ids of the copies.',
      { clips: ids },
      [],
      ({ clips }, c) => c.edits.duplicate(chosen(c, clips)),
      { hidden: true },
    ),
    C(
      'clip.nest',
      'Nest clips',
      'Turns clips into one clip with its own timeline inside, to move, trim, grade and animate as a whole. Returns its id.',
      { clips: ids, name: { type: 'string' } },
      [],
      ({ clips, name }, c) => {
        const g = c.edits.cuts.nest(chosen(c, clips), name);
        c.engine.store.select([g]);
        return g;
      },
      { enabled: some },
    ),
    C(
      'clip.unnest',
      'Undo a nest',
      'Puts the clips inside back on the timeline. Returns them.',
      { clip: id },
      ['clip'],
      ({ clip }, c) => c.edits.cuts.unnest(clipOf(c, clip)),
    ),
    C(
      'timeline.open',
      'Open a nested sequence',
      'Its tracks replace the main ones in the timeline until it is closed. Leave the clip out to go back to the main timeline.',
      { clip: id },
      [],
      ({ clip }, c) => c.edits.enter(clip ?? null),
      { readOnly: true },
    ),
    C('clip.ungroup', 'Ungroup', 'Returns the ids that were inside.', { clip: id }, ['clip'], ({ clip }, c) =>
      c.edits.cuts.ungroup(clipOf(c, clip)),
    ),
    C(
      'frame.resize',
      'Change the frame size',
      'Clips keep their relative place.',
      { width: { type: 'integer', minimum: 16 }, height: { type: 'integer', minimum: 16 } },
      ['width', 'height'],
      ({ width, height }, c) => c.edits.resizeFrame(width, height),
    ),
    C(
      'clip.delete',
      'Delete clips',
      '',
      { clips: ids },
      [],
      ({ clips }, c) => {
        for (const x of chosen(c, clips)) {
          if (c.engine.block.isValid(x)) {
            c.engine.block.destroy(x);
          }
        }
        c.edits.tidy();
      },
      { hidden: true },
    ),
    C(
      'shape.combine',
      'Combine shapes',
      'One shape out of several. `Difference` cuts the others out of the lowest one. Returns its id.',
      { clips: ids, how: { type: 'string', enum: ['Union', 'Difference', 'Intersection', 'XOR', 'Merge'] } },
      ['clips', 'how'],
      ({ clips, how }, c) =>
        c.edits.figures.combine(
          (clips as Id[]).map((x) => clipOf(c, x)),
          how,
        ),
    ),
    C(
      'shape.path',
      'Draw a shape from a path',
      'SVG path data in the pixels of the clip. Replaces the shape a clip has.',
      { clip: id, path: { type: 'string' } },
      ['clip', 'path'],
      ({ clip, path }, c) => c.edits.figures.setPoints(clipOf(c, clip), contoursOf(path)),
    ),
    C(
      'text.curve',
      'Set text along a curve',
      'A ready-made curve that fits the text, `straight` to undo it, or an SVG path of your own in the pixels of the text’s box.',
      {
        clip: id,
        curve: { type: 'string', enum: [...CURVES, 'straight'] },
        path: { type: 'string' },
        offset: { type: 'number', minimum: -1, maximum: 1 },
        flipped: { type: 'boolean' },
      },
      ['clip'],
      ({ clip, curve, path, offset, flipped }, c) => {
        const x = clipOf(c, clip);
        const B = c.engine.block;
        if (curve) {
          c.edits.figures.curve(x, curve === 'straight' ? null : curve);
        }
        if (path) {
          B.setTextOnPath(x, path);
        }
        if (offset !== undefined) {
          B.setTextOnPathOffset(x, offset);
        }
        if (flipped !== undefined) {
          B.setTextOnPathFlipped(x, flipped);
        }
      },
    ),
    C(
      'text.warp',
      'Warp a text',
      'Bends the letters themselves.',
      {
        clip: id,
        style: {
          type: 'string',
          enum: [
            'None',
            'Arc',
            'ArcLower',
            'ArcUpper',
            'Arch',
            'Bulge',
            'ShellLower',
            'ShellUpper',
            'Flag',
            'Wave',
            'Fish',
            'Rise',
            'Fisheye',
            'Inflate',
            'Squeeze',
            'Twist',
          ],
        },
        bend: { type: 'number', minimum: -1, maximum: 1, default: 0.5 },
      },
      ['clip', 'style'],
      ({ clip, style, bend }, c) => {
        const x = clipOf(c, clip);
        c.engine.block.setEnum(x, 'text/warpStyle', style);
        c.engine.block.setFloat(x, 'text/warpBend', bend ?? 0.5);
      },
    ),
    C(
      'clip.set',
      'Set a property',
      'On a clip or whichever of its parts has it (fill, shape, blur…). Animated properties get a keyframe at the playhead.',
      {
        clip: id,
        property: { type: 'string' },
        value: { description: 'Number, text, true/false or {r,g,b,a}' },
      },
      ['clip', 'property', 'value'],
      ({ clip, property, value }, c) => c.edits.set(owner(c, clipOf(c, clip), property), property, value),
    ),
    C(
      'clip.keyframes',
      'Set keyframes',
      'Replaces the keyframes of a property. Times count from the clip’s start.',
      {
        clip: id,
        property: { type: 'string' },
        keyframes: {
          type: 'array',
          items: {
            type: 'object',
            required: ['time', 'value'],
            properties: {
              time: { type: 'number', minimum: 0 },
              value: { description: 'Number or {r,g,b,a}' },
              easing: { type: 'string', enum: [...EASINGS, 'Hold'] },
            },
          },
        },
      },
      ['clip', 'property', 'keyframes'],
      ({ clip, property, keyframes }, c) => {
        const o = owner(c, clipOf(c, clip), property);
        if (!keyframes.length) {
          return c.engine.block.removeKeyframes(o, property);
        }
        c.engine.block.setTimedKeyframes(
          o,
          property,
          keyframes
            .map((k: any): Keyframe => ({
              time: k.time,
              value:
                typeof k.value === 'object'
                  ? { type: 'Color', value: k.value }
                  : { type: 'Float', value: k.value },
              easing:
                k.easing === 'Hold' ? { type: 'Hold' } : { type: 'Preset', preset: k.easing ?? 'EaseInOut' },
            }))
            .sort((a: Keyframe, b: Keyframe) => a.time - b.time),
        );
      },
    ),
    C(
      'clip.pin',
      'Pin corners',
      'Fit a clip onto four points of the frame, such as a screen in a shot. Animate it by calling this again at another time after setting keyframes on pin/… properties.',
      {
        clip: id,
        corners: {
          type: 'array',
          items: { type: 'array', items: { type: 'number' } },
          description: 'Four [x, y] in frame pixels, clockwise from the top left. Leave out to undo the pin',
        },
      },
      ['clip'],
      ({ clip, corners }, c) =>
        corners ? c.edits.pin(clipOf(c, clip), corners) : c.edits.unpin(clipOf(c, clip)),
    ),
    C(
      'clip.tilt',
      'Tilt in 3D',
      'Turn a clip in space around its pivot.',
      {
        clip: id,
        x: { type: 'number', description: 'Degrees, top away from you when positive' },
        y: { type: 'number', description: 'Degrees, right side towards you when positive' },
        distance: {
          type: 'number',
          description: 'How far the camera stands, 0.6 (strong perspective) to 10 (almost none). Default 2',
        },
      },
      ['clip'],
      ({ clip, x, y, distance }, c) => {
        clipOf(c, clip);
        if (x !== undefined) {
          c.edits.set(clip, 'tilt/x', (x * Math.PI) / 180);
        }
        if (y !== undefined) {
          c.edits.set(clip, 'tilt/y', (y * Math.PI) / 180);
        }
        if (distance !== undefined) {
          c.edits.set(clip, 'tilt/distance', distance);
        }
      },
    ),
    C(
      'clip.effect',
      'Add an effect',
      'Returns the effect’s id.',
      {
        clip: id,
        effect: { type: 'string', description: `One of: ${typesOf('effect').join(', ')}, or a plugin’s` },
        properties: props,
      },
      ['clip', 'effect'],
      ({ clip, effect, properties }, c) => {
        if (!TYPES[shortType(effect, 'effect')]) {
          throw new EngineError(`There is no effect "${effect}". There are: ${typesOf('effect').join(', ')}`);
        }
        const e = c.engine.block.createEffect(effect, true);
        assign(c, e, properties);
        c.engine.block.appendEffect(clipOf(c, clip), e);
        return e;
      },
    ),
    C(
      'clip.effect.move',
      'Move an effect',
      'Effects work from the first to the last, so their order changes the picture. Position 0 is the first.',
      { clip: id, effect: { type: 'integer' }, position: { type: 'integer', minimum: 0 } },
      ['clip', 'effect', 'position'],
      ({ clip, effect, position }, c) => {
        const { block } = c.engine;
        const on = clipOf(c, clip);
        block.moveEffect(on, block.getEffects(on).indexOf(effect), position);
      },
    ),
    C(
      'shader.write',
      'Write a shader',
      'Makes an effect or a transition from GLSL, or changes one everywhere it is used when `shader` is given, and puts a new one on clips. Write `void mainImage(out vec4 color, in vec2 at)` with the origin at the bottom left and colors without alpha multiplied in. `iChannel0` is the clip; in a transition `iChannel0` is the clip that goes, `iChannel1` the one that comes and `iProgress` runs from 0 to 1. Also there: iResolution, iTime, iFrame. Describe its controls in `settings`; each is a uniform with that name, which the code can use without declaring. It is compiled first, and a mistake comes back with its line. Returns the shader’s id and the ids of the effects or transitions.',
      {
        code: { type: 'string' },
        settings: {
          type: 'object',
          description:
            'A JSON Schema: { "type": "object", "properties": { … } }. A property can be a number or integer with minimum, maximum and default (float, int); a boolean (bool); a string with enum (an int counting from 0); a string with format "color" and a default such as "#ff8800" (a vec4); or a string with contentMediaType "image/*" (read with texture(name, uv)). `title` is the label. When changing code, leave it out to keep the settings',
        },
        name: { type: 'string' },
        kind: { type: 'string', enum: ['effect', 'transition'] },
        shader: { type: 'string', description: 'The id of one to change' },
        clips: {
          ...ids,
          description: 'Default: the selected clips. An empty list only keeps it in the project',
        },
      },
      ['code'],
      ({ code, settings, name, kind, shader, clips }, c) => {
        const S = c.edits.shaders;
        const is = shader === undefined ? undefined : S.get(shader).id;
        const made = S.write({ code, settings, id: is, label: name, kind });
        const as = kindsOf(S.get(made).definition)[0]!;
        return {
          shader: made,
          blocks: is
            ? S.users(made).map((b) => b.id)
            : clips?.length === 0 || (clips === undefined && some(c) !== true)
              ? []
              : S.use(made, chosen(c, clips), as),
        };
      },
    ),
    C(
      'shader.use',
      'Use one of the project’s shaders',
      'Returns the ids of the effects or transitions.',
      { shader: { type: 'string' }, clips: ids },
      ['shader'],
      ({ shader, clips }, c) => c.edits.shaders.use(shader, chosen(c, clips)),
      { enabled: some },
    ),
    C(
      'shader.list',
      'List the project’s shaders',
      'With their code and where they are used.',
      {},
      [],
      (_, c) =>
        c.edits.shaders.list().map((p) => ({
          id: p.id,
          name: p.label,
          kind: kindsOf(p.definition)[0],
          code: p.code,
          settings: toJsonSchema(settingsOf(p)),
          blocks: c.edits.shaders.users(p.id).map((b) => b.id),
        })),
      { readOnly: true },
    ),
    C(
      'shader.remove',
      'Delete a shader',
      'It has to be off every clip first.',
      { shader: { type: 'string' } },
      ['shader'],
      ({ shader }, c) => c.edits.shaders.remove(shader),
    ),
    C(
      'color.correct',
      'Correct color',
      'Sets any part of a clip’s color correction and leaves the rest. -1 to 1 unless noted: temperature, tint, exposure (stops, -5 to 5), contrast, highlights, shadows, whites, blacks, saturation, vibrance, hue; wheels lift, gamma, gain, offset as "gain/x", "gain/y" (red is +x, hue runs counterclockwise) and "gain/level"; curves "curve/master", "curve/red"… as points from 0 to 1, and "curve/hueSaturation", "curve/hueHue", "curve/hueLuma" by hue around 0.5; a secondary with "key/enabled", "key/hue" (0 to 1), "key/hueWidth", "key/exposure"…',
      { clips: ids, values: props },
      ['values'],
      ({ clips, values: v }, c) =>
        chosen(c, clips)
          .filter((x) => c.engine.block.supportsEffects(x))
          .map((x) => c.edits.color(x, v)),
    ),
    C(
      'color.look',
      'Apply a look',
      '',
      {
        clips: ids,
        look: { type: 'string', enum: LOOKS.map((l) => l.id) },
        amount: { type: 'number', minimum: 0, maximum: 1, default: 1 },
      },
      ['look'],
      ({ clips, look, amount }, c) =>
        chosen(c, clips)
          .filter((x) => c.engine.block.supportsEffects(x))
          .map((x) => c.edits.color(x, { ...LOOKS.find((l) => l.id === look)!.values, amount }, true)),
    ),
    C(
      'color.lut',
      'Apply a LUT',
      'A .cube file. `first` runs it before the other corrections, for camera log footage. Leave the address out to remove it.',
      {
        clips: ids,
        uri: { type: 'string' },
        intensity: { type: 'number', minimum: 0, maximum: 1, default: 1 },
        first: { type: 'boolean', default: false },
      },
      [],
      ({ clips, uri, intensity, first }, c) =>
        chosen(c, clips)
          .filter((x) => c.engine.block.supportsEffects(x))
          .map((x) =>
            c.edits.color(x, {
              'lut/fileURI': uri ?? '',
              'lut/intensity': intensity,
              'lut/when': first ? 'First' : 'Last',
            }),
          ),
    ),
    C(
      'color.copy',
      'Copy color',
      'From one clip to others.',
      { from: id, clips: ids },
      ['from'],
      ({ from, clips }, c) => {
        const B = c.engine.block;
        const e = B.getEffects(clipOf(c, from)).find((x) => B.getType(x).endsWith('effect/color'));
        if (e === undefined) {
          throw new EngineError('That clip has no color correction');
        }
        for (const x of chosen(c, clips)) {
          if (x !== from && B.supportsEffects(x)) {
            const old = B.getEffects(x).findIndex((y) => B.getType(y).endsWith('effect/color'));
            if (old >= 0) {
              B.removeEffect(x, old);
            }
            B.insertEffect(x, B.duplicate(e, false), 0);
          }
        }
      },
    ),
    C(
      'audio.duck',
      'Duck under other sound',
      'Turns sound down by itself while something more important plays. How far follows how loud that is at each moment, so it comes back up between words; no keyframes. For tracks: say which are `dialogue`, and every other track makes room. For single `clips`: `mode` is "duck" to make room, "lead" to have the others make room for it (a sound effect, say), "off" for neither, "auto" to go by its track. `amount` is the most it goes down in dB; 0 is just enough to hear the other sound clearly.',
      {
        clips: { ...ids, description: 'Only these clips' },
        mode: { type: 'string', enum: ['auto', 'duck', 'lead', 'off'] },
        dialogue: { type: 'array', items: { type: 'integer' }, description: 'Track ids' },
        tracks: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Only change settings on these tracks',
        },
        on: { type: 'boolean', default: true },
        amount: { type: 'number', minimum: 0, maximum: 40 },
        threshold: {
          type: 'number',
          minimum: -60,
          maximum: 0,
          description: 'Sound under this many dB never counts',
        },
        attack: sec('Seconds to go down'),
        hold: sec('Seconds to stay down after a sound'),
        release: sec('Seconds to come back'),
        lookahead: sec('Seconds it starts early'),
      },
      [],
      ({ clips, mode, dialogue, tracks, on, ...rest }, c) => {
        const B = c.engine.block;
        const ev = c.engine.runtime.evaluator;
        if (clips?.length) {
          return {
            clips: c.edits.duck(
              clips.map((x: Id) => clipOf(c, x)),
              {
                mode: ({ auto: 'Auto', duck: 'Duck', lead: 'Lead', off: 'Off' } as const)[
                  (mode ?? (on ? (rest.amount === undefined ? 'duck' : undefined) : 'off')) as 'auto'
                ],
                amount: rest.amount,
              },
            ),
          };
        }
        const all = soundTracks(ev, page(c)).filter((t) => t.clips.length);
        const led = (): boolean => all.some((t) => t.clips.some((x) => duckModeOf(ev, x, t.id) === 'Lead'));
        for (const t of dialogue ?? []) {
          B.setEnum(clipOf(c, t), 'track/role', 'Dialogue');
        }
        if (on && !dialogue?.length && !led()) {
          throw new EngineError(
            'Nothing leads yet. Give the ids of the dialogue tracks in `dialogue`, or of clips with mode "lead"',
          );
        }
        if (!tracks) {
          B.setBool(page(c), 'duck/enabled', on);
        }
        const changed = (tracks ?? all.map((t) => t.id)).filter((t: Id) => roleOf(ev, t) !== 'Dialogue');
        for (const t of changed) {
          if (tracks || on) {
            B.setBool(t, 'duck/enabled', on);
          }
          for (const [k, v] of Object.entries(rest)) {
            if (v !== undefined) {
              B.setFloat(t, `duck/${k}`, v as number);
            }
          }
        }
        return { ducked: on ? changed : [] };
      },
    ),
    C(
      'audio.sound',
      'Shape sound',
      `EQ and compression on a clip or a track (or the whole mix with neither). A preset (${SOUND_PRESETS.map((x) => x.id).join(', ')}) and/or values such as "gain" and "eq/low/gain" in dB, "pan", "eq/lowCut" in Hz, "compressor/threshold".`,
      {
        target: { type: 'integer', description: 'Clip or track id' },
        preset: { type: 'string', enum: SOUND_PRESETS.map((x) => x.id) },
        values: props,
      },
      [],
      ({ target, preset, values: v }, c) =>
        c.edits.sound(
          target === undefined ? page(c) : clipOf(c, target),
          { ...SOUND_PRESETS.find((x) => x.id === preset)?.values, ...v },
          preset !== undefined,
        ),
    ),
    C(
      'audio.loudness',
      'Measure loudness',
      'Of the finished mix, or of some clips alone. Returns integrated and loudest short-term LUFS (ITU-R BS.1770) and the true peak in dB.',
      { clips: ids },
      [],
      ({ clips }, c) => c.engine.runtime.loudness(page(c), { clips }),
      { readOnly: true },
    ),
    C(
      'audio.normalize',
      'Match loudness',
      'Sets the gain of the mix, or of each given clip, so it measures at the target in LUFS: -14 for streaming, -16 for podcasts, -23 for broadcast in Europe.',
      { target: { type: 'number', default: -14, maximum: -5 }, clips: ids },
      [],
      async ({ target, clips }, c) => {
        const set = async (on: Id, only?: Id[]): Promise<number> => {
          const { integrated } = await c.engine.runtime.loudness(page(c), { clips: only });
          if (!Number.isFinite(integrated)) {
            throw new EngineError('There is no sound to measure');
          }
          const now = c.engine.block.getFloat(on, 'sound/gain');
          const next = Math.min(24, Math.max(-24, now + target - integrated));
          c.engine.block.setFloat(on, 'sound/gain', next);
          return next;
        };
        if (!clips?.length) {
          return { gain: await set(page(c)) };
        }
        const out: Record<string, number> = {};
        for (const x of clips) {
          const m = c.edits.mediaOf(clipOf(c, x));
          if (m !== null) {
            out[x] = await set(m, [x]);
          }
        }
        return out;
      },
    ),
    C(
      'mask.add',
      'Add a mask',
      'Shows only part of a clip, or limits an adjustment layer to an area. Points run from 0 to 1 across the clip, with optional curve handles ix, iy, ox, oy relative to each point. Several masks combine in order. Feather in pixels. Returns the mask’s id; keyframe or change it with property names such as "modifier/mask/x" (offset, 1 is the clip’s width), "…/rotation", "…/scaleX", "…/path".',
      {
        clip: id,
        shape: { type: 'string', enum: ['rectangle', 'ellipse', 'path'], default: 'rectangle' },
        points: {
          type: 'array',
          items: {
            type: 'object',
            required: ['x', 'y'],
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              ix: { type: 'number' },
              iy: { type: 'number' },
              ox: { type: 'number' },
              oy: { type: 'number' },
            },
          },
        },
        mode: { type: 'string', enum: ['Add', 'Subtract', 'Intersect'] },
        feather: { type: 'number', minimum: 0 },
        opacity: { type: 'number', minimum: 0, maximum: 1 },
        inverted: { type: 'boolean' },
      },
      ['clip'],
      ({ clip, shape, points, ...rest }, c) =>
        c.edits.masks.add(clipOf(c, clip), points ? 'path' : shape, points, rest),
    ),
    C(
      'mask.track',
      'Track a mask',
      'Follows what is under the mask through the video and keyframes the mask to stay on it. Returns how many frames, and where it was lost if it was.',
      {
        clip: id,
        mask: { type: 'integer', description: 'Default: the first mask' },
        from: sec('Timeline time to start at. Default: the playhead'),
        direction: { type: 'string', enum: ['forward', 'backward', 'both'], default: 'forward' },
      },
      ['clip'],
      ({ clip, mask, from, direction }, c) => {
        const m = mask ?? c.edits.masks.list(clipOf(c, clip))[0];
        if (m === undefined) {
          throw new EngineError('This clip has no mask');
        }
        return c.edits.masks.track(clip, m, { from, direction });
      },
    ),
    C(
      'mask.remove',
      'Remove masks',
      'One, or all of a clip’s.',
      { clip: id, mask: { type: 'integer' } },
      ['clip'],
      ({ clip, mask }, c) => {
        for (const m of mask === undefined ? c.edits.masks.list(clipOf(c, clip)) : [mask]) {
          c.edits.masks.remove(clip, m);
        }
      },
    ),
    C(
      'clip.adjustment',
      'Add an adjustment layer',
      'Its effects, color and blur change everything below it. Returns its id.',
      { start: sec('Default: the playhead'), duration: { ...sec('Seconds'), default: 5 } },
      [],
      ({ start, duration }, c) => c.edits.adjustment(start ?? c.edits.now(), duration),
    ),
    C(
      'clip.animate',
      'Animate in, out or in a loop',
      '',
      {
        clip: id,
        slot: { type: 'string', enum: ['in', 'loop', 'out'] },
        animation: {
          type: 'string',
          description: `One of: ${typesOf('animation').join(', ')}, or a plugin’s`,
        },
        duration: sec('Seconds'),
        properties: props,
      },
      ['clip', 'slot', 'animation'],
      ({ clip, slot, animation, duration, properties }, c) => {
        const { block: B } = c.engine;
        const short = animation.replace(/^animation\//, '');
        if (!TYPES[`animation/${short}`] || isLoop(short) !== (slot === 'loop')) {
          throw new EngineError(
            `"${animation}" can't be used for ${slot}. Use one of: ${typesOf('animation')
              .filter((t) => isLoop(t) === (slot === 'loop'))
              .join(', ')}`,
          );
        }
        const a = B.createAnimation(short, true);
        if (duration) {
          B.setDuration(a, duration);
        }
        assign(c, a, properties);
        (slot === 'in' ? B.setInAnimation : slot === 'out' ? B.setOutAnimation : B.setLoopAnimation).call(
          B,
          clipOf(c, clip),
          a,
        );
        return a;
      },
    ),
    C(
      'clip.transition',
      'Set a transition',
      'By default into the next clip on the same track, which must touch it. `at` puts it on this clip alone instead: `start` comes in from what is underneath, `end` goes out to it. On sound those are fades. Leave `transition` out to remove it.',
      {
        clip: id,
        transition: {
          type: 'string',
          description: `One of: ${typesOf('transition').join(', ')}, or a plugin’s`,
        },
        duration: sec('Seconds'),
        at: { type: 'string', enum: ['next', 'start', 'end'], default: 'next' },
      },
      ['clip'],
      ({ clip, transition, duration, at }, c) => {
        clipOf(c, clip);
        if (at !== 'next') {
          c.edits.edge(clip, at === 'start' ? 'head' : 'tail', transition ?? null, duration);
          return;
        }
        if (c.edits.next(clip) === null) {
          throw new EngineError(
            'No clip follows this one on its track. Use `at` to put it on this clip alone',
          );
        }
        c.edits.transition(clip, transition ?? null);
        if (transition && duration) {
          c.edits.setTransitionDuration(clip, duration);
        }
      },
    ),
    C(
      'clip.speed',
      'Change speed',
      '1 is normal, 0.5 half, 2 double. Replaces a speed ramp. Slower clips get longer, up to the next clip.',
      { clip: id, speed: { type: 'number', minimum: 0.0625 } },
      ['clip', 'speed'],
      ({ clip, speed }, c) => c.edits.setSpeed(clipOf(c, clip), Math.min(10, speed)),
    ),
    C(
      'clip.reverse',
      'Play backwards',
      'Turns a clip around, with its sound. Run it again to turn it back.',
      { clip: id, on: { type: 'boolean' } },
      ['clip'],
      ({ clip, on }, c) => c.edits.reverse(clipOf(c, clip), on),
    ),
    C(
      'clip.keep-pitch',
      'Keep pitch',
      'Voices sound natural at any speed.',
      { clip: id, on: { type: 'boolean', default: true } },
      ['clip'],
      ({ clip, on }, c) => {
        const m = c.edits.mediaOf(clipOf(c, clip));
        if (m === null) {
          throw new EngineError('This clip has no sound');
        }
        c.engine.block.setKeepPitch(m, on);
      },
    ),
    C(
      'clip.speed-ramp',
      'Ramp speed',
      'Give keyframes, or a ready-made shape. Times count from the clip’s start; 0 holds the frame. The clip gets shorter if its footage runs out.',
      {
        clip: id,
        shape: { type: 'string', enum: ['slow-middle', 'fast-middle', 'ease-in', 'ease-out', 'pulse'] },
        keyframes: {
          type: 'array',
          items: {
            type: 'object',
            required: ['time', 'speed'],
            properties: {
              time: { type: 'number', minimum: 0 },
              speed: { type: 'number', minimum: 0 },
              easing: { type: 'string', enum: [...EASINGS, 'Hold'] },
            },
          },
        },
      },
      ['clip'],
      ({ clip, shape, keyframes }, c) => {
        const media = c.edits.mediaOf(clipOf(c, clip));
        if (media === null) {
          throw new EngineError('Only video and sound have a speed');
        }
        if (!keyframes?.length) {
          return c.edits.cuts.ramp(clip, shape ?? 'slow-middle');
        }
        c.engine.block.setTimedKeyframes(
          media,
          'playback/speed',
          keyframes
            .map((k: any): Keyframe => ({
              time: k.time,
              value: { type: 'Float', value: Math.min(8, k.speed) },
              easing:
                k.easing === 'Hold' ? { type: 'Hold' } : { type: 'Preset', preset: k.easing ?? 'EaseInOut' },
            }))
            .sort((a: Keyframe, b: Keyframe) => a.time - b.time),
        );
        c.edits.refit(clip);
      },
    ),
    C(
      'clip.freeze',
      'Freeze a frame',
      'Holds the picture at a time and moves the rest along. Returns the held clip.',
      {
        clip: id,
        at: sec('Timeline time. Default: the playhead'),
        duration: { ...sec('Seconds'), default: 2 },
      },
      ['clip'],
      ({ clip, at, duration }, c) => c.edits.cuts.freeze(clipOf(c, clip), at ?? c.edits.now(), duration),
    ),
    C(
      'clip.ripple',
      'Ripple trim',
      'Trim one edge by some seconds and close or open the timeline behind it. Positive moves the edge later. Returns how far it went.',
      { clip: id, edge: { type: 'string', enum: ['start', 'end'] }, by: { type: 'number' } },
      ['clip', 'edge', 'by'],
      ({ clip, edge, by }, c) => c.edits.cuts.ripple(clipOf(c, clip), edge).move(by),
    ),
    C(
      'clip.roll',
      'Roll a cut',
      'Move the cut after a clip without moving anything else.',
      { clip: { ...id, description: 'The clip before the cut' }, by: { type: 'number' } },
      ['clip', 'by'],
      ({ clip, by }, c) => {
        const next = c.edits.next(clipOf(c, clip));
        if (next === null) {
          throw new EngineError('No clip follows this one on its track');
        }
        return c.edits.cuts.roll(clip, next).move(by);
      },
    ),
    C(
      'clip.slip',
      'Slip a clip',
      'Show a later (positive) or earlier part of the source in the same place.',
      { clip: id, by: { type: 'number', description: 'Seconds of source' } },
      ['clip', 'by'],
      ({ clip, by }, c) => c.edits.cuts.slip(clipOf(c, clip)).move(by),
    ),
    C(
      'clip.slide',
      'Slide a clip',
      'Move it between its neighbors, which give and take the time.',
      { clip: id, by: { type: 'number' } },
      ['clip', 'by'],
      ({ clip, by }, c) => c.edits.cuts.slide(clipOf(c, clip)).move(by),
    ),
    C(
      'clip.stretch',
      'Fit to a length',
      'Plays the same footage faster or slower so the clip lasts this long.',
      { clip: id, duration: sec('Seconds') },
      ['clip', 'duration'],
      ({ clip, duration }, c) =>
        c.edits.cuts.stretch(clipOf(c, clip), 'end').move(duration - c.engine.block.getDuration(clip)),
    ),
    C(
      'clip.ripple-delete',
      'Delete and close the gap',
      '',
      { clips: ids },
      [],
      ({ clips }, c) => c.edits.cuts.rippleDelete(chosen(c, clips)),
      { enabled: some, shortcut: '⇧⌫' },
    ),
    C(
      'clip.detach-audio',
      'Detach audio',
      'Puts a video’s sound on its own track, linked to the picture. Returns the sound clip.',
      { clips: ids },
      [],
      ({ clips }, c) =>
        chosen(c, clips)
          .filter((x) => c.edits.mediaOf(x) !== null && !c.engine.block.getType(x).endsWith('/audio'))
          .map((x) => c.edits.cuts.detachAudio(x)),
      { enabled: some },
    ),
    C(
      'clip.link',
      'Link clips',
      'Linked clips are selected together.',
      { clips: ids },
      [],
      ({ clips }, c) => c.edits.cuts.link(chosen(c, clips)),
      { enabled: some },
    ),
    C(
      'clip.unlink',
      'Unlink clips',
      '',
      { clips: ids },
      [],
      ({ clips }, c) => c.edits.cuts.unlink(chosen(c, clips)),
      { enabled: some },
    ),
    C(
      'timeline.cut-all',
      'Cut all tracks',
      'At a time. Returns the new clips.',
      { at: sec('Default: the playhead') },
      [],
      ({ at }, c) => c.edits.cuts.cutAt(at ?? c.edits.now()),
      { shortcut: '⇧S' },
    ),
    C(
      'timeline.set-range',
      'Set in and out',
      'The part lift, extract and range export use. Leave both out to clear it.',
      { start: sec('Seconds'), end: sec('Seconds') },
      [],
      ({ start, end }, c) => {
        c.edits.cuts.range =
          start === undefined && end === undefined
            ? null
            : { start: start ?? 0, end: end ?? c.engine.block.getDuration(page(c)) };
      },
      { hidden: true },
    ),
    C(
      'timeline.edit',
      'Three-point edit',
      'Puts part of a file on the timeline. Mark any three of source in, source out, timeline in and timeline out, and the fourth follows; the timeline uses its own in and out marks, or the playhead. Returns the new clip’s id.',
      {
        uri: { type: 'string' },
        kind: { type: 'string', enum: ['video', 'audio'] },
        name: { type: 'string' },
        sourceIn: sec('Seconds'),
        sourceOut: sec('Seconds'),
        length: sec('Full length of the source. Default: read from the file'),
        width: { type: 'number' },
        height: { type: 'number' },
        recordIn: sec('Timeline in. Default: its mark'),
        recordOut: sec('Timeline out. Default: its mark'),
        mode: { type: 'string', enum: ['insert', 'overwrite'], default: 'overwrite' },
        take: {
          type: 'string',
          enum: ['both', 'picture', 'sound'],
          default: 'both',
          description: 'Use only the picture or only the sound of a video',
        },
        track: {
          type: 'integer',
          description: 'Track for the picture. 0 makes a new one. Default: the main one',
        },
        soundTrack: {
          type: 'integer',
          description: 'Track for the sound. 0 makes a new one. Default: a free one',
        },
      },
      ['uri', 'kind'],
      async (p, c) => {
        const r = c.edits.cuts.range;
        const total = p.length ?? (await c.engine.runtime.probe(p.uri)).duration;
        const given = p.recordIn !== undefined || p.recordOut !== undefined;
        const f = threePoint({
          sourceIn: p.sourceIn,
          sourceOut: p.sourceOut,
          sourceLength: total,
          recordIn: given ? p.recordIn : r && r.open !== 'start' ? r.start : null,
          recordOut: given ? p.recordOut : r && r.open !== 'end' ? r.end : null,
          now: c.edits.now(),
        });
        if (!(f.duration > 0.01)) {
          throw new EngineError('Nothing is left between those points');
        }
        const video = p.kind === 'video';
        const { cuts } = c.edits;
        const { block: B, runtime } = c.engine;
        const aimed = p.track !== undefined || p.soundTrack !== undefined;
        if (video && p.take === 'sound' && !(await runtime.probe(p.uri)).hasAudio) {
          throw new EngineError('This file has no sound');
        }
        const kind = video && p.take === 'sound' ? 'audio' : p.kind;
        const size =
          p.width && p.height
            ? { width: p.width, height: p.height }
            : kind === 'video'
              ? await runtime.probe(p.uri).then((i) => ({ width: i.width, height: i.height }))
              : {};
        const made = (await media.run(
          {
            uri: p.uri,
            kind,
            from: f.from,
            duration: f.duration,
            start: f.at,
            length: total,
            ...(aimed ? {} : { mode: p.mode }),
            ...size,
          },
          c,
        )) as Id;
        if (p.name) {
          B.setName(made, p.name);
        }
        if (kind === 'video') {
          if (p.take === 'picture') {
            B.setMuted(c.edits.mediaOf(made)!, true);
          } else {
            await cuts.separate(made);
          }
        }
        if (aimed) {
          cuts.arrive(made, f.at, p.mode, {
            picture: p.track,
            sound: p.soundTrack ?? (kind === 'video' ? cuts.freeSound(f.at, f.at + f.duration) : undefined),
          });
        }
        c.edits.cuts.range = null;
        c.engine.store.select([made]);
        // Leave the playhead after it, ready for the next one.
        c.engine.block.setPlaybackTime(page(c), f.at + f.duration);
        return made;
      },
    ),
    C(
      'timeline.mark-in',
      'Mark in',
      'At the playhead.',
      {},
      [],
      (_, c) => {
        const now = c.edits.now();
        const r = c.edits.cuts.range;
        const both = r !== null && r.open !== 'end' && r.end > now;
        c.edits.cuts.range = both
          ? { start: now, end: r.end }
          : { start: now, end: Math.max(now + 0.02, c.engine.block.getDuration(page(c))), open: 'end' };
      },
      { shortcut: 'I' },
    ),
    C(
      'timeline.mark-out',
      'Mark out',
      'At the playhead.',
      {},
      [],
      (_, c) => {
        const now = c.edits.now();
        const r = c.edits.cuts.range;
        const both = r !== null && r.open !== 'start' && r.start < now;
        c.edits.cuts.range = both ? { start: r.start, end: now } : { start: 0, end: now, open: 'start' };
      },
      { shortcut: 'O' },
    ),
    C(
      'timeline.clear-range',
      'Clear in and out',
      '',
      {},
      [],
      (_, c) => {
        c.edits.cuts.range = null;
      },
      { shortcut: '⌥X', enabled: (c) => c.edits.cuts.range !== null || 'No range is set' },
    ),
    C(
      'timeline.lift',
      'Lift the range',
      'Empties the marked range and leaves a gap.',
      {},
      [],
      (_, c) => {
        c.edits.cuts.lift(c.edits.cuts.range!);
        c.edits.cuts.range = null;
        c.edits.tidy();
      },
      { shortcut: ';', enabled: (c) => c.edits.cuts.range !== null || 'Mark an in and an out first' },
    ),
    C(
      'timeline.extract',
      'Extract the range',
      'Takes the marked range out and closes up.',
      {},
      [],
      (_, c) => {
        c.edits.cuts.extract(c.edits.cuts.range!);
        c.edits.cuts.range = null;
      },
      { shortcut: "'", enabled: (c) => c.edits.cuts.range !== null || 'Mark an in and an out first' },
    ),
    C(
      'timeline.insert-gap',
      'Insert a gap',
      'Moves everything after a time along, cutting clips that cross it.',
      { at: sec('Default: the playhead'), duration: { ...sec('Seconds'), default: 1 } },
      [],
      ({ at, duration }, c) => c.edits.cuts.makeRoom(at ?? c.edits.now(), duration),
    ),
    C(
      'timeline.close-gap',
      'Close a gap',
      '',
      { track: { type: 'integer' }, at: sec('A time inside the gap') },
      ['track', 'at'],
      ({ track, at }, c) => c.edits.cuts.closeGap(track, at),
    ),
    C(
      'timeline.trim-head',
      'Trim to the playhead, from the start',
      'Drops what is before the playhead and closes up.',
      {},
      [],
      (_, c) => c.edits.cuts.trimTo(c.edits.now(), 'head', c.engine.block.findAllSelected()),
      { shortcut: 'Q' },
    ),
    C(
      'timeline.trim-tail',
      'Trim to the playhead, from the end',
      'Drops what is after the playhead and closes up.',
      {},
      [],
      (_, c) => c.edits.cuts.trimTo(c.edits.now(), 'tail', c.engine.block.findAllSelected()),
      { shortcut: 'W' },
    ),
    C(
      'timeline.next-cut',
      'Go to the next cut',
      '',
      {},
      [],
      (_, c) => c.engine.block.setPlaybackTime(page(c), c.edits.cuts.nextEdit(c.edits.now())),
      { readOnly: true, shortcut: '↓' },
    ),
    C(
      'timeline.previous-cut',
      'Go to the previous cut',
      '',
      {},
      [],
      (_, c) => c.engine.block.setPlaybackTime(page(c), c.edits.cuts.previousEdit(c.edits.now())),
      { readOnly: true, shortcut: '↑' },
    ),
    C(
      'timeline.select-forward',
      'Select everything from here on',
      '',
      { at: sec('Default: the playhead'), track: { type: 'integer' } },
      [],
      ({ at, track }, c) => c.engine.store.select(c.edits.cuts.from(at ?? c.edits.now(), track)),
      { readOnly: true },
    ),
    C(
      'timeline.select-backward',
      'Select everything up to here',
      '',
      { at: sec('Default: the playhead'), track: { type: 'integer' } },
      [],
      ({ at, track }, c) => c.engine.store.select(c.edits.cuts.until(at ?? c.edits.now(), track)),
      { readOnly: true },
    ),
    C(
      'timeline.trim-edit',
      'Move an edit',
      'Moves the cut nearest the playhead, on the clips given or the top track. Where two clips touch both sides move, so nothing else shifts. Give seconds, or leave `by` out to bring the edit to the playhead. Returns how far it went.',
      { clips: ids, by: sec('Seconds, negative for earlier') },
      [],
      ({ clips, by }, c) =>
        c.edits.cuts.trimBy(
          (clips as Id[] | undefined)?.map((x) => clipOf(c, x)) ?? c.engine.block.findAllSelected(),
          c.edits.now(),
          by ?? 'playhead',
        ),
    ),
    C(
      'clip.enable',
      'Turn clips on or off',
      'A clip that is off stays on the timeline but is neither seen nor heard.',
      { clips: ids, on: { type: 'boolean' } },
      ['on'],
      ({ clips, on }, c) => {
        for (const x of new Set(chosen(c, clips).flatMap((id) => c.edits.cuts.linked(id)))) {
          c.engine.block.setVisible(x, on);
        }
      },
    ),
    C(
      'clip.retime',
      'Set speed and duration',
      'Plays clips faster or slower. Speed 2 is twice as fast. With `ripple`, what comes after closes up or makes room.',
      {
        clips: ids,
        speed: { type: 'number' },
        reverse: { type: 'boolean' },
        keepPitch: { type: 'boolean' },
        ripple: { type: 'boolean', default: false },
      },
      [],
      ({ clips, ...how }, c) => {
        const done = new Set<Id>();
        for (const x of chosen(c, clips)) {
          if (!done.has(x) && c.edits.mediaOf(x) !== null) {
            c.edits.cuts.linked(x).forEach((y) => done.add(y));
            c.edits.retime(x, how);
          }
        }
      },
    ),
    C(
      'project.clip-colors',
      'Set clip colors',
      'The colors clips have on the timeline by what they are, for this project. Any CSS color; null goes back to the theme. Returns the colors the project sets.',
      {
        video: { type: ['string', 'null'] as never },
        image: { type: ['string', 'null'] as never },
        text: { type: ['string', 'null'] as never },
        shape: { type: ['string', 'null'] as never },
        audio: { type: ['string', 'null'] as never },
        group: { type: ['string', 'null'] as never, description: 'Nests, groups and adjustment layers' },
      },
      [],
      (colors, c) => {
        c.edits.colors.set(colors);
        return c.edits.colors.get();
      },
    ),
    C(
      'timeline.ripple-all',
      'Ripple all tracks together',
      'On keeps every unlocked track and the markers in sync while rippling; off moves only the clip’s own track.',
      { on: { type: 'boolean' } },
      [],
      ({ on }, c) => c.engine.editor.setSetting('timeline/rippleAll', on ?? !c.edits.cuts.together),
      { readOnly: true },
    ),
    C(
      'clip.mask',
      'Mask a clip',
      'Show a clip only through another. Leave `source` out to remove the mask.',
      {
        clip: id,
        source: { type: 'integer' },
        mode: { type: 'string', enum: ['Alpha', 'AlphaInverted', 'Luma', 'LumaInverted'], default: 'Alpha' },
      },
      ['clip'],
      ({ clip, source, mode }, c) => c.engine.block.setMatte(clipOf(c, clip), source ?? null, mode),
    ),
    C(
      'clip.paste-attributes',
      'Paste attributes',
      'Puts how one clip looks, moves and sounds onto others. Give `from`, or leave it out to use the clip that was copied. Everything but speed unless `attributes` says otherwise.',
      {
        clips: ids,
        from: id,
        attributes: { type: 'array', items: { type: 'string', enum: [...ATTRIBUTES] } },
      },
      [],
      ({ clips, from, attributes }, c) => {
        if (from !== undefined) {
          c.edits.copy([clipOf(c, from)]);
        }
        return c.edits.pasteAttributes(chosen(c, clips), attributes as Attribute[] | undefined);
      },
      { enabled: some },
    ),
    C(
      'component.create',
      'Make a clip reusable',
      'It becomes the original. Copies of it follow every change, and keep their own words, footage and timing.',
      { clip: id, name: { type: 'string' } },
      [],
      ({ clip, name }, c) => {
        const [x] = chosen(c, clip === undefined ? undefined : [clip]);
        c.engine.components.convert(x!);
        if (name) {
          c.engine.block.setName(x!, name);
        }
        return x;
      },
      { enabled: some },
    ),
    C(
      'component.add',
      'Add a copy of a reusable clip',
      'At a time, on the top track. `values` sets the names the original publishes. Returns the copy’s id.',
      {
        component: { type: 'integer', description: 'The original, or any copy' },
        start: sec('Default: the playhead'),
        text: {
          type: 'array',
          items: { type: 'string' },
          description: 'New words for its texts, in their order',
        },
        values: { type: 'object', description: 'Name and new value, as text' },
      },
      ['component'],
      ({ component, start, text, values }, c) => {
        const C2 = c.engine.components;
        const main = c.engine.block.isValid(component)
          ? C2.isComponent(component)
            ? component
            : C2.main(component)
          : null;
        if (main === null) {
          throw new EngineError('That is not a reusable clip');
        }
        const copy = C2.place(main, start ?? c.edits.now());
        const texts = (x: Id): Id[] =>
          c.engine.block.getType(x).endsWith('/text') ? [x] : c.engine.block.getChildren(x).flatMap(texts);
        const all = texts(copy);
        if ((text?.length ?? 0) > all.length) {
          throw new EngineError(`It has ${all.length} text${all.length === 1 ? '' : 's'}`);
        }
        (text as string[] | undefined)?.forEach((s, i) => c.engine.block.replaceText(all[i]!, s));
        for (const [k, v] of Object.entries((values ?? {}) as Record<string, string>)) {
          C2.write(copy, k, v);
        }
        c.engine.store.select([copy]);
        return copy;
      },
    ),
    C(
      'component.list',
      'List reusable clips',
      'Each original with its copies.',
      {},
      [],
      (_, c) =>
        c.engine.components.all().map((x) => ({
          id: x,
          name: c.engine.block.getName(x),
          placed: c.engine.block.getParent(x) !== null,
          copies: c.engine.components.instances(x),
          values: c.engine.components.names(x),
        })),
      { readOnly: true },
    ),
    C(
      'component.original',
      'Go to the original',
      'Selects it, or puts it back if it was deleted from the timeline.',
      { clip: id },
      [],
      ({ clip }, c) => {
        const E = c.edits;
        const B2 = c.engine.block;
        const [x] = chosen(c, clip === undefined ? undefined : [clip]);
        const main = c.engine.components.main(x!);
        if (main === null) {
          throw new EngineError('This does not follow another clip');
        }
        if (B2.getParent(main) === null) {
          c.engine.components.place(main, E.now(), true);
        }
        const p = c.engine.runtime.evaluator.page(main);
        if (p !== null && p !== E.page()) {
          E.sequences.open(p);
        }
        const nest = B2.getParent(B2.getParent(main)!);
        if (nest !== null && nest !== E.root() && nest !== E.page() && E.isNest(nest)) {
          E.enter(nest);
        } else if (nest === E.page() && E.root() !== nest) {
          E.enter(null);
        }
        const at = c.engine.runtime.evaluator.start(main);
        const to = c.engine.runtime.evaluator.end(main);
        if (E.now() < at || E.now() >= to) {
          B2.setPlaybackTime(E.page()!, at + Math.min(1, (to - at) / 2));
        }
        c.engine.store.select([main]);
        return main;
      },
      { enabled: some },
    ),
    C(
      'component.push',
      'Use this look everywhere',
      'Gives the original, and so every copy, the look of this copy. Words and footage stay.',
      { clip: id },
      [],
      ({ clip }, c) => c.engine.components.push(chosen(c, clip === undefined ? undefined : [clip])[0]!),
      { enabled: some },
    ),
    C(
      'component.reset',
      'Undo the changes on a copy',
      'It becomes the same as the original again. When it plays stays.',
      { clip: id },
      [],
      ({ clip }, c) => c.engine.components.reset(chosen(c, clip === undefined ? undefined : [clip])[0]!),
      { enabled: some },
    ),
    C(
      'component.detach',
      'Stop following the original',
      'The copy becomes an ordinary clip.',
      { clip: id },
      [],
      ({ clip }, c) => c.engine.components.detach(chosen(c, clip === undefined ? undefined : [clip])[0]!),
      { enabled: some },
    ),
    C(
      'component.release',
      'Stop reusing a clip',
      'The original and all its copies become ordinary clips.',
      { clip: id },
      [],
      ({ clip }, c) => {
        const [x] = chosen(c, clip === undefined ? undefined : [clip]);
        if (!c.engine.components.isComponent(x!)) {
          throw new EngineError('This is not a reusable clip');
        }
        c.engine.components.release(x!);
      },
      { enabled: some },
    ),
    C(
      'clip.tie',
      'Group clips on the timeline',
      'They stay on their tracks and are picked, moved and deleted as one.',
      { clips: ids },
      [],
      ({ clips }, c) => c.edits.cuts.group(chosen(c, clips)),
      { enabled: some },
    ),
    C(
      'clip.untie',
      'Take timeline groups apart',
      '',
      { clips: ids },
      [],
      ({ clips }, c) => c.edits.cuts.degroup(chosen(c, clips)),
      { enabled: some },
    ),
    C(
      'clip.shift',
      'Move clips together',
      'By some seconds and by tracks, keeping their distances.',
      {
        clips: ids,
        by: { type: 'number', description: 'Seconds, negative for earlier' },
        tracks: { type: 'integer', description: 'Tracks up, negative for down' },
      },
      [],
      ({ clips, by, tracks }, c) =>
        c.edits.cuts.shift(c.edits.cuts.families(chosen(c, clips)), by ?? 0, { picture: tracks ?? 0 }),
      { enabled: some },
    ),
    C(
      'clip.group',
      'Combine clips into one picture',
      'Returns its id.',
      { clips: ids },
      [],
      ({ clips }, c) => {
        const l = chosen(c, clips);
        if (!c.engine.block.isGroupable(l)) {
          throw new EngineError('These clips can’t be grouped');
        }
        const g = c.engine.block.group(l);
        c.edits.tidy();
        return g;
      },
      { hidden: true },
    ),
    C(
      'clip.select',
      'Select clips',
      '',
      { clips: { ...ids, description: 'An empty list selects nothing' } },
      ['clips'],
      ({ clips }, c) => c.engine.store.select(clips.map((x: Id) => clipOf(c, x))),
      { readOnly: true },
    ),
    C(
      'sequence.list',
      'List the sequences',
      'The project’s timelines: id, name, length, frame and which one is open. The first is the main one. Every other command works on the open one.',
      {},
      [],
      (_, c) => c.edits.sequences.list(),
      { readOnly: true, hidden: true },
    ),
    C(
      'sequence.create',
      'New sequence',
      'An empty timeline, and opens it. Returns its id.',
      {
        name: { type: 'string' },
        width: { type: 'integer', minimum: 16 },
        height: { type: 'integer', minimum: 16 },
      },
      [],
      ({ name, width, height }, c) => {
        const s = c.edits.sequences;
        const id = s.create(name, width && height ? { width, height } : undefined);
        s.open(id);
        return id;
      },
    ),
    C(
      'sequence.duplicate',
      'Duplicate the sequence',
      'A copy to keep working on, named as the next version, and opens it. The original stays as it was. Returns the copy’s id.',
      { sequence: { type: 'integer', description: 'Default: the open one' }, name: { type: 'string' } },
      [],
      ({ sequence, name }, c) => {
        const s = c.edits.sequences;
        const id = s.duplicate(sequence ?? page(c), name);
        s.open(id);
        return id;
      },
    ),
    C(
      'sequence.open',
      'Open a sequence',
      '',
      { sequence: { type: 'integer' } },
      ['sequence'],
      ({ sequence }, c) => c.edits.sequences.open(sequence),
      { readOnly: true },
    ),
    C(
      'sequence.rename',
      'Rename a sequence',
      '',
      { sequence: { type: 'integer', description: 'Default: the open one' }, name: { type: 'string' } },
      ['name'],
      ({ sequence, name }, c) => c.edits.sequences.rename(sequence ?? page(c), name),
    ),
    C(
      'sequence.move',
      'Move a sequence',
      'Its place among the others. 0 makes it the main one.',
      { sequence: { type: 'integer' }, index: { type: 'integer', minimum: 0 } },
      ['sequence', 'index'],
      ({ sequence, index }, c) => c.edits.sequences.move(sequence, index),
    ),
    C(
      'sequence.delete',
      'Delete the sequence',
      '',
      { sequence: { type: 'integer', description: 'Default: the open one' } },
      [],
      ({ sequence }, c) => c.edits.sequences.remove(sequence ?? page(c)),
      { enabled: (c) => c.edits.sequences.ids().length > 1 || 'A project needs at least one sequence' },
    ),
    C(
      'sequence.insert',
      'Put a sequence in this one',
      'A copy, as one nested clip. Later changes to the original don’t reach it. Returns the clip’s id.',
      { sequence: { type: 'integer' }, start: sec('Default: the playhead') },
      ['sequence'],
      ({ sequence, start }, c) => c.edits.sequences.insert(sequence, start),
    ),
    C(
      'caption.show',
      'Show or hide the captions of the sound',
      'Captions of this sequence that follow its sound: cuts, moves and speed changes carry them along. They show the words of files whose words are known; see caption.transcripts.',
      { on: { type: 'boolean', default: true }, style: { type: 'string' } },
      [],
      ({ on, style }, c) => c.edits.spoken.show(on ?? !c.edits.spoken.shown(), { style }),
    ),
    C(
      'caption.animate',
      'Set how captions come in',
      '',
      { motion: { type: 'string', enum: CAPTION_MOTIONS.map((m) => m.id) }, track: { type: 'integer' } },
      ['motion'],
      ({ motion, track }, c) => c.edits.captions.animate(motion, captionTrack(c, track)),
      { enabled: hasCaptions },
    ),
    C(
      'caption.leave',
      'Leave clips out of the captions',
      'Such as a song. `out: false` puts them back.',
      { clips: ids, out: { type: 'boolean', default: true } },
      ['clips'],
      ({ clips, out }, c) => (clips as Id[]).forEach((x) => c.edits.spoken.leave(clipOf(c, x), out ?? true)),
    ),
    C(
      'caption.unlink',
      'Stop following the sound',
      'An ordinary caption track from now on, timed by hand.',
      {},
      [],
      (_, c) => {
        const t = c.edits.spoken.track();
        if (t === null) {
          throw new EngineError('These captions don’t follow the sound');
        }
        c.edits.spoken.unlink(t);
      },
      { enabled: (c) => c.edits.spoken.track() !== null || 'There are no captions that follow the sound' },
    ),
    C(
      'caption.transcripts',
      'What is said in the files',
      'The words of each file with their times in it, corrected.',
      {
        file: { type: 'string', description: 'The address of one file' },
        words: { type: 'boolean', default: false },
      },
      [],
      ({ file, words }, c) =>
        c.edits.spoken
          .files()
          .filter((u) => file === undefined || u === file)
          .map((u) => ({
            file: u,
            language: c.edits.spoken.heard(u)?.language,
            text: c.edits.spoken.text(u),
            ...(words ? { words: c.edits.spoken.words(u) } : {}),
          })),
      { readOnly: true },
    ),
    C(
      'caption.add',
      'Add captions',
      'From cues: text with a start and an end in seconds, and optionally the time of each word. Makes a caption track, or fills the one given.',
      {
        cues: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              start: sec('Seconds'),
              end: sec('Seconds'),
              text: { type: 'string' },
              words: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { text: { type: 'string' }, start: sec('Seconds'), end: sec('Seconds') },
                },
              },
            },
          },
        },
        style: { type: 'string', description: 'See caption.styles' },
        track: { type: 'integer' },
      },
      ['cues'],
      ({ cues, style, track }, c) => c.edits.captions.add(cues, { style, track }),
    ),
    C(
      'caption.import',
      'Import captions',
      'From the text of a .srt or .vtt file.',
      { text: { type: 'string' }, style: { type: 'string' } },
      ['text'],
      ({ text, style }, c) => c.edits.captions.add(c.edits.captions.parse(text), { style }),
    ),
    C(
      'caption.insert',
      'New caption',
      'One caption at the playhead or a time, on the caption track.',
      { text: { type: 'string', default: 'New caption' }, time: sec('Seconds') },
      [],
      ({ text, time }, c) => {
        const id = c.edits.captions.insert(time ?? c.edits.now(), text);
        c.engine.store.select([id]);
        return id;
      },
    ),
    C(
      'caption.set',
      'Change a caption',
      'Its words, or when it starts and ends.',
      { caption: id, text: { type: 'string' }, start: sec('Seconds'), end: sec('Seconds') },
      ['caption'],
      ({ caption, text, start, end }, c) => {
        const K = c.edits.captions;
        const ev = c.engine.runtime.evaluator;
        if (!K.is(clipOf(c, caption))) {
          throw new EngineError(`Clip ${caption} is not a caption`);
        }
        if (text !== undefined) {
          K.text(caption, text);
        }
        if (start !== undefined || end !== undefined) {
          K.retime(caption, start ?? ev.start(caption), end ?? ev.end(caption));
        }
      },
    ),
    C(
      'caption.split',
      'Split a caption',
      'Before a letter of its text, or at a time from its start. Returns the second one.',
      { caption: id, letter: { type: 'integer', minimum: 1 }, time: sec('Seconds from its start') },
      ['caption'],
      ({ caption, letter, time }, c) => c.edits.captions.split(clipOf(c, caption), { letter, time }),
    ),
    C('caption.merge', 'Join with the caption before', '', { caption: id }, ['caption'], ({ caption }, c) =>
      c.edits.captions.merge(clipOf(c, caption)),
    ),
    C(
      'caption.regroup',
      'Make captions longer or shorter',
      'Regroups the words of a caption track. Each word keeps its time.',
      {
        track: { type: 'integer' },
        words: { type: 'integer', minimum: 1, description: 'The most words in one caption' },
        letters: { type: 'integer', minimum: 4 },
        seconds: sec('The longest one may stay'),
      },
      [],
      ({ track, ...rules }, c) =>
        c.edits.captions.regroup(
          captionTrack(c, track),
          Object.fromEntries(Object.entries(rules).filter(([, v]) => v !== undefined)),
        ),
      { enabled: hasCaptions },
    ),
    C(
      'caption.style',
      'Set the caption style',
      'A look for the whole track, or only for the captions given.',
      {
        style: { type: 'string', description: 'See caption.styles' },
        track: { type: 'integer' },
        clips: ids,
      },
      ['style'],
      ({ style, track, clips }, c) => c.edits.captions.style(style, captionTrack(c, track), clips),
      { enabled: hasCaptions },
    ),
    C(
      'caption.match',
      'Use this look on all captions',
      'Copies the look and place of one caption to the rest of its track.',
      { caption: id },
      [],
      ({ caption }, c) => c.edits.captions.match(caption ?? chosen(c)[0]!),
      {
        enabled: (c, given) =>
          c.edits.captions.is(Number(given?.caption ?? c.engine.block.findAllSelected()[0] ?? -1)) ||
          'Select a caption first',
      },
    ),
    C(
      'caption.place',
      'Move the captions',
      'Where the whole track sits in the frame.',
      { at: { type: 'string', enum: ['top', 'middle', 'bottom'] }, track: { type: 'integer' } },
      ['at'],
      ({ at, track }, c) => {
        c.edits.captions.place(captionTrack(c, track), {
          x: 0.5,
          y: at === 'top' ? 0.1 : at === 'middle' ? 0.5 : 0.9,
          hold: at === 'top' ? 0 : at === 'middle' ? 0.5 : 1,
        });
      },
      { enabled: hasCaptions },
    ),
    C(
      'caption.list',
      'List the captions',
      'With their times and, if asked, the time of each word.',
      { track: { type: 'integer' }, words: { type: 'boolean', default: false } },
      [],
      ({ track, words }, c) =>
        c.edits.captions
          .tracks()
          .filter((t) => track === undefined || t === track)
          .map((t) => {
            const clips = c.edits.captions.list(t);
            return {
              track: t,
              style: c.edits.captions.styleOf(t),
              captions: c.edits.captions
                .cues(t)
                .map(({ words: w, ...q }, i) => ({ id: clips[i], ...q, ...(words ? { words: w } : {}) })),
            };
          }),
      { readOnly: true },
    ),
    C(
      'caption.styles',
      'List the caption styles',
      '',
      {},
      [],
      (_, c) =>
        c.edits.captions
          .styles()
          .map((x) => ({ id: x.id, label: x.label, highlight: x.values['text/highlight/mode'] ?? 'None' })),
      { readOnly: true },
    ),
    C(
      'caption.export',
      'Captions as a file',
      'The text of a .srt or .vtt file. `words` keeps word times, in .vtt only.',
      {
        format: { type: 'string', enum: ['srt', 'vtt'], default: 'srt' },
        words: { type: 'boolean' },
        track: { type: 'integer' },
      },
      [],
      ({ format, words, track }, c) => c.edits.captions.write(captionTrack(c, track), format ?? 'srt', words),
      { readOnly: true, enabled: hasCaptions },
    ),
    C(
      'text.style',
      'Style part of a text',
      'Changes the letters from `from` up to `to`, or all of them. `match` finds a phrase instead.',
      {
        clip: id,
        from: { type: 'integer', minimum: 0 },
        to: { type: 'integer', minimum: 0 },
        match: { type: 'string' },
        color: { type: 'object', description: '{ r, g, b, a } from 0 to 1' },
        weight: {
          type: 'string',
          enum: ['thin', 'extraLight', 'light', 'normal', 'medium', 'semiBold', 'bold', 'extraBold', 'heavy'],
        },
        italic: { type: 'boolean' },
        size: { type: 'number', minimum: 1, description: 'Pixels' },
        case: { type: 'string', enum: ['Normal', 'Uppercase', 'Lowercase', 'Titlecase'] },
        underline: { type: 'boolean' },
        strikethrough: { type: 'boolean' },
        list: { type: 'string', enum: ['None', 'Unordered', 'Ordered'] },
      },
      ['clip'],
      ({ clip, from, to, match, ...v }, c) => {
        const { block: B } = c.engine;
        const text = B.getString(clipOf(c, clip), 'text/text');
        let a = from ?? 0;
        let z = to ?? text.length;
        if (match !== undefined) {
          a = text.indexOf(match);
          if (a < 0) {
            throw new EngineError(`"${match}" is not in this text`);
          }
          z = a + match.length;
        }
        if (v.color) {
          B.setTextColor(clip, { a: 1, ...v.color }, a, z);
        }
        if (v.weight) {
          B.setTextFontWeight(clip, v.weight, a, z);
        }
        if (v.italic !== undefined) {
          B.setTextFontStyle(clip, v.italic ? 'italic' : 'normal', a, z);
        }
        if (v.size) {
          B.setTextFontSize(clip, v.size, {}, a, z);
        }
        if (v.case) {
          B.setTextCase(clip, v.case, a, z);
        }
        if (v.underline !== undefined || v.strikethrough !== undefined) {
          const now = B.getTextDecorations(clip, a, z)[0]!.lines;
          const on = (n: string, x: boolean | undefined): boolean => x ?? now.includes(n);
          B.setTextDecoration(
            clip,
            {
              lines: [
                on('Underline', v.underline) && 'Underline',
                on('Strikethrough', v.strikethrough) && 'Strikethrough',
                now.includes('Overline') && 'Overline',
              ].filter((x): x is string => !!x),
            },
            a,
            z,
          );
        }
        if (v.list) {
          for (const p of B.getTextParagraphIndices(clip, a, z)) {
            B.setTextListStyle(clip, v.list, p);
          }
        }
      },
    ),
    C(
      'marker.add',
      'Add a marker',
      'At the playhead unless a time is given. With `uri`, on that file: it then shows on every clip that uses the moment. Returns its number.',
      {
        name: { type: 'string', default: 'Marker' },
        time: sec('Seconds'),
        duration: sec('Seconds'),
        ...marking,
      },
      [],
      ({ uri, ...m }, c) => c.edits.markers.add({ ...m, time: m.time ?? c.edits.now() }, uri),
      { shortcut: 'M' },
    ),
    C(
      'marker.update',
      'Change a marker',
      'Name, time, length, color or note. Returns its number, which changes when it moves past another.',
      {
        index: { type: 'integer', minimum: 0, description: 'Its number, from 0, in order of time' },
        name: { type: 'string' },
        time: sec('Seconds'),
        duration: sec('Seconds. 0 for a single moment'),
        ...marking,
      },
      ['index'],
      ({ index, uri, ...change }, c) => c.edits.markers.update(index, change, uri),
    ),
    C(
      'marker.remove',
      'Remove a marker',
      '',
      { index: { type: 'integer', minimum: 0 }, uri: marking.uri },
      ['index'],
      ({ index, uri }, c) => c.edits.markers.remove(index, uri),
    ),
    C(
      'marker.list',
      'List the markers',
      'Of the open sequence, or of a file.',
      { uri: marking.uri },
      [],
      ({ uri }, c) => c.edits.markers.list(uri),
      { readOnly: true },
    ),
    C(
      'marker.clear',
      'Remove all markers',
      '',
      { uri: marking.uri },
      [],
      ({ uri }, c) => c.edits.markers.set([], uri),
      {
        enabled: (c, given) =>
          c.edits.markers.list(given?.uri as string | undefined).length > 0 || 'There are no markers',
      },
    ),
    C(
      'bin.list',
      'List the bins',
      'Every bin with its number, name, the bin it is in, and the items in it. Items are media addresses and `sequence:<id>`. Items in no bin are at the top.',
      {},
      [],
      (_, c) => {
        const home = [...c.edits.bins.home()];
        return c.edits.bins
          .list()
          .map((b) => ({ ...b, items: home.filter(([, at]) => at === b.id).map(([k]) => k) }));
      },
      { readOnly: true },
    ),
    C(
      'bin.create',
      'New bin',
      'Returns its number.',
      {
        name: { type: 'string', default: 'Bin' },
        parent: { type: 'integer', description: 'The bin to put it in. Default: the top' },
        items,
      },
      [],
      (p, c) => c.edits.bins.create(p.name, p.parent ?? null, p.items),
    ),
    C(
      'bin.rename',
      'Rename a bin',
      '',
      { bin: { type: 'integer' }, name: { type: 'string' } },
      ['bin', 'name'],
      ({ bin, name }, c) => c.edits.bins.rename(bin, name),
    ),
    C(
      'bin.move',
      'Move a bin',
      'Into another one, or to the top.',
      { bin: { type: 'integer' }, parent: { type: 'integer', description: 'Default: the top' } },
      ['bin'],
      ({ bin, parent }, c) => c.edits.bins.move(bin, parent ?? null),
    ),
    C(
      'bin.delete',
      'Delete a bin',
      'What is in it moves up. No media is removed.',
      { bin: { type: 'integer' } },
      ['bin'],
      ({ bin }, c) => c.edits.bins.remove(bin),
    ),
    C(
      'bin.put',
      'Put items in a bin',
      '',
      { items, bin: { type: 'integer', description: 'Default: the top' } },
      ['items'],
      (p, c) => c.edits.bins.put(p.items, p.bin ?? null),
    ),
    C(
      'media.rename',
      'Rename media in the project',
      'The name people see here. The file keeps its own.',
      { uri: { type: 'string', description: 'Its address, or `sequence:<id>`' }, name: { type: 'string' } },
      ['uri', 'name'],
      ({ uri, name }, c) => c.edits.bins.label(uri, name),
    ),
    C(
      'media.annotate',
      'Write notes on media',
      'Label, tags, comments, good or no good and more, for media and sequences. What is left out stays; an empty text clears it.',
      {
        items,
        label: { type: 'string', enum: Object.keys(LABELS) },
        tags: { type: 'array', items: { type: 'string' } },
        comment: { type: 'string' },
        description: { type: 'string' },
        log: { type: 'string', description: 'Log note' },
        scene: { type: 'string' },
        shot: { type: 'string' },
        good: { type: 'boolean', description: 'true is good, false is no good' },
      },
      ['items'],
      ({ items: list, ...about }, c) => c.edits.bins.note(list, about),
    ),
    C(
      'media.notes',
      'Read the notes on media',
      'What people wrote down, by item, and the bin each is in.',
      {},
      [],
      (_, c) => {
        const home = c.edits.bins.home();
        const notes = c.edits.bins.notes();
        return Object.fromEntries(
          [...new Set([...home.keys(), ...Object.keys(notes)])].map((k) => [
            k,
            { ...notes[k], ...(home.has(k) ? { bin: home.get(k) } : {}) },
          ]),
        );
      },
      { readOnly: true },
    ),
    C(
      'playback.seek',
      'Move the playhead',
      '',
      { time: sec('Seconds') },
      ['time'],
      ({ time }, c) => c.engine.block.setPlaybackTime(page(c), time),
      { readOnly: true },
    ),
    C(
      'timeline.export',
      'Write the timeline for another editor',
      'As OTIO, Final Cut Pro 7 XML or EDL, for Premiere, Resolve and others. Returns the text of each file, the media it needs, and notes on what the format could not hold. Tell the person those notes. `folder` is where the media sits on the other computer.',
      {
        format: { type: 'string', enum: ['otio', 'xml', 'edl'], default: 'otio' },
        name: { type: 'string' },
        folder: { type: 'string' },
      },
      [],
      ({ format, name, folder }, c) => c.edits.interchange.write({ format, name, folder }),
      { readOnly: true, hidden: true },
    ),
    C(
      'timeline.import',
      'Read a timeline from another editor',
      'Takes the text of an OTIO, Final Cut Pro 7 XML or EDL file. Media is matched by name with what the project has; the rest is left offline to be located. `replace` swaps the whole timeline, `add` puts it at the playhead as one nested clip.',
      {
        text: { type: 'string' },
        mode: { type: 'string', enum: ['replace', 'add'], default: 'replace' },
        frameRate: {
          type: 'number',
          description:
            'For an EDL, which does not say. Default: a guess from its timecodes, so ask the person if you can',
          minimum: 1,
        },
      },
      ['text'],
      ({ text, mode, frameRate }, c) =>
        c.edits.interchange.importTimeline({ name: 'timeline', text }, { mode, frameRate }),
      { hidden: true },
    ),
    C(
      'media.list',
      'List the media in use',
      'Every file the timeline uses: its name, address, length, timecode of the first frame in seconds, reel, the clips it is in, and whether it is offline.',
      {},
      [],
      (_, c) => c.edits.interchange.media.check(),
      { readOnly: true, hidden: true },
    ),
    C(
      'media.relink',
      'Point clips at another file',
      'Every clip that uses `from` uses `to` instead, showing the same moments. Returns warnings.',
      {
        from: { type: 'string', description: 'Address in use now' },
        to: { type: 'string', description: 'Address of the new file' },
        name: { type: 'string', description: 'Original file name of the new one' },
      },
      ['from', 'to'],
      ({ from, to, name }, c) => c.edits.interchange.media.relink(from, to, name ? { name } : {}),
      { hidden: true },
    ),
    C(
      'media.describe',
      'Set a file’s reel or timecode',
      'Used when handing the cut to another editor.',
      {
        uri: { type: 'string' },
        reel: { type: 'string' },
        start: sec('Timecode of its first frame, in seconds'),
      },
      ['uri'],
      ({ uri, reel, start }, c) => c.edits.interchange.media.note(uri, { reel, start }),
      { hidden: true },
    ),
    C(
      'variable.set',
      'Set a variable',
      'Text such as {{name}} shows it, and linked properties follow it. `type` is needed only for a new one that isn’t text: colors take "#ff8800", images an address.',
      {
        name: { type: 'string' },
        value: { description: 'Text, number, color or address' },
        type: { type: 'string', enum: ['String', 'Color', 'Number', 'Image', 'Typeface'] },
      },
      ['name', 'value'],
      ({ name, value, type }, c) => {
        const V = c.engine.variable;
        if (type === 'Image' && !V.has(name)) {
          V.setImage(name, String(value));
        } else if (type === 'Color' && !V.has(name)) {
          V.setColor(name, typeof value === 'string' ? parseColor(value) : value);
        } else if (type === 'Typeface' && !V.has(name)) {
          V.setTypeface(name, typeof value === 'string' ? { name: value, fonts: [] } : value);
        } else {
          V.setAny(name, type === 'Number' ? Number(value) : value);
        }
      },
    ),
    C(
      'variable.list',
      'List the variables',
      'With their kind, value and where they are used.',
      {},
      [],
      (_, c) =>
        c.engine.variable.findAllKeys().map((k) => ({
          name: k,
          type: c.engine.variable.getType(k),
          value: c.edits.templates.fields().find((f) => f.variable === k)?.value,
          uses: c.engine.variable.findAllUses({ key: k }).map(({ key: _k, ...u }) => u),
        })),
      { readOnly: true },
    ),
    C(
      'variable.rename',
      'Rename a variable',
      'Everything that uses it keeps working.',
      { name: { type: 'string' }, to: { type: 'string' } },
      ['name', 'to'],
      ({ name, to }, c) => c.engine.variable.rename(name, to),
    ),
    C(
      'variable.remove',
      'Remove a variable',
      'What followed it keeps the value it has now.',
      { name: { type: 'string' } },
      ['name'],
      ({ name }, c) => {
        if (!c.engine.variable.has(name)) {
          throw new EngineError(`There is no variable "${name}"`);
        }
        c.engine.variable.detachUses(name);
        c.engine.variable.remove(name);
      },
    ),
    C(
      'variable.link',
      'Link a property to a variable',
      'The property then follows it. Leave out `name` to unlink.',
      {
        clip: id,
        property: {
          type: 'string',
          description: 'Such as fill/color/value, text/fontSize or fill/image/imageFileURI',
        },
        name: { type: 'string' },
      },
      ['clip', 'property'],
      ({ clip, property, name }, c) => {
        const o = owner(c, clipOf(c, clip), property);
        if (name === undefined) {
          c.engine.block.removeVariableBinding(o, property);
        } else {
          c.engine.block.setVariableBinding(o, property, name);
        }
      },
    ),
    C(
      'template.fields',
      'What there is to fill in',
      'Every variable and open clip, by the name `template.fill` takes.',
      {},
      [],
      (_, c) => c.edits.templates.fields(),
      { readOnly: true },
    ),
    C(
      'template.fill',
      'Fill in the template',
      'Values by field name: text, a number, a color such as "#ff8800", or the address of a file.',
      { values: { type: 'object' } },
      ['values'],
      ({ values }, c) => c.edits.templates.fill(values),
    ),
    C(
      'template.open',
      'Leave a clip open to change',
      'For people who fill in the template. Everything not left open is locked for them.',
      {
        clip: id,
        parts: {
          type: 'array',
          items: { type: 'string', enum: Object.keys(OPENINGS) },
          description: 'Default: the words of a text, the file of a picture, video or sound',
        },
        name: { type: 'string', description: 'What the field is called' },
      },
      ['clip'],
      ({ clip, parts, name }, c) => {
        c.edits.templates.open(clipOf(c, clip), parts);
        if (name) {
          c.engine.block.setName(clip, name);
        }
      },
    ),
    C('template.close', 'Lock a clip again', '', { clip: id }, ['clip'], ({ clip }, c) =>
      c.edits.templates.close(clipOf(c, clip)),
    ),
    C(
      'template.insert',
      'Insert a template',
      'A saved project, as one clip at a time on the timeline.',
      { scene: { type: 'string', description: 'The saved project' }, start: sec('Seconds') },
      ['scene'],
      ({ scene, start }, c) => c.edits.templates.insert(scene, start),
    ),
    C(
      'template.apply',
      'Start from a template',
      'Replaces what is here with a saved project, in the frame this one has.',
      { scene: { type: 'string' } },
      ['scene'],
      ({ scene }, c) => c.edits.templates.apply(scene),
    ),
    C(
      'guide.set',
      'Set the guides',
      'Lines over the picture to line things up with. They replace those that were there; empty lists remove them. Exports never show them. Returns the guides.',
      {
        vertical: {
          type: 'array',
          items: { type: 'number' },
          description: 'From 0 at the left to 1 at the right',
        },
        horizontal: {
          type: 'array',
          items: { type: 'number' },
          description: 'From 0 at the top to 1 at the bottom',
        },
        viewer: { type: 'string', enum: ['record', 'source'], default: 'record' },
      },
      [],
      ({ vertical, horizontal, viewer }, c) => {
        c.edits.guides.set(
          { ...(vertical ? { x: vertical } : {}), ...(horizontal ? { y: horizontal } : {}) },
          viewer,
        );
        return c.edits.guides.get(viewer);
      },
    ),
    C('edit.undo', 'Undo', '', {}, [], (_, c) => c.engine.editor.undo(), {
      readOnly: true,
      hidden: true,
      enabled: (c) => c.engine.editor.canUndo() || 'There is nothing to undo',
    }),
    C('edit.redo', 'Redo', '', {}, [], (_, c) => c.engine.editor.redo(), {
      readOnly: true,
      hidden: true,
      enabled: (c) => c.engine.editor.canRedo() || 'There is nothing to redo',
    }),
    C(
      'clip.effects.clear',
      'Remove effects from the selection',
      '',
      { clips: ids },
      [],
      ({ clips }, c) => {
        for (const x of chosen(c, clips)) {
          for (let i = c.engine.block.getEffects(x).length; i--;) {
            c.engine.block.removeEffect(x, i);
          }
        }
      },
      { enabled: some },
    ),
  ];
}
