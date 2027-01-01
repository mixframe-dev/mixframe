/** The kinds of model an editor can use. Vendors never appear here: a provider is whatever the host plugs in. */
import { fromZod, isZod, type ZodInputs } from '../core/schema/zod';
import type { InputField, InputSchema, MediaKind } from '../core/schema/fields';

export interface ModelType {
  id: string;
  label: string;
  group: string;
  /** What comes back. `data` results are for code and the assistant, not the timeline. */
  output: MediaKind | 'text' | 'captions' | 'mask' | 'data';
  /** What to ask for when the provider doesn't say. */
  inputs: InputSchema;
  /** Input that is usually the selected clip; the result then replaces it unless told otherwise. */
  source?: string;
  /** Listed in the Generate panel. */
  panel: boolean;
  icon?: string;
}
const prompt = (placeholder: string, title = 'Prompt'): InputField => ({
  type: 'string',
  title,
  required: true,
  multiline: true,
  placeholder,
});
const optional = (placeholder: string, title = 'Prompt'): InputField => ({
  ...prompt(placeholder, title),
  required: false,
});
const media = (title: string, accept: InputField['accept'], required = true): InputField => ({
  type: 'media',
  title,
  accept,
  required,
});
const seconds = (value: number, max: number): InputField => ({
  type: 'number',
  title: 'Length',
  default: value,
  minimum: 1,
  maximum: max,
  step: 1,
  unit: 's',
});
const ratio: InputField = {
  type: 'string',
  title: 'Shape',
  enum: [{ id: 'auto', label: 'Automatic' }, '16:9', '9:16', '1:1', '4:5'],
  default: 'auto',
};
const seed: InputField = { type: 'integer', title: 'Seed', minimum: 0, advanced: true };
const factor: InputField = {
  type: 'integer',
  title: 'Scale',
  enum: [
    { id: 2, label: '2×' },
    { id: 4, label: '4×' },
  ],
  default: 2,
};
const language: InputField = { type: 'string', title: 'Language', placeholder: 'Detect' };
const voice: InputField = { type: 'string', title: 'Voice', format: 'voice' };
const sample: InputField = {
  type: 'media',
  title: 'Voice to copy',
  accept: ['audio', 'video'],
  hidden: true,
};

const T = (
  group: string,
  id: string,
  label: string,
  output: ModelType['output'],
  inputs: InputSchema,
  more: Partial<ModelType> = {},
): ModelType => ({ id, label, group, output, inputs, panel: true, ...more });
const LIST: ModelType[] = [
  T('Language', 'llm', 'Language model', 'text', {}, { panel: false }),
  T(
    'Language',
    'embedding',
    'Embeddings',
    'data',
    { text: { type: 'string' }, media: media('Media', ['image', 'video', 'audio'], false) },
    { panel: false },
  ),
  T(
    'Language',
    'moderation',
    'Moderation',
    'data',
    { text: { type: 'string' }, media: media('Media', ['image', 'video', 'audio'], false) },
    { panel: false },
  ),

  T(
    'Understand',
    'speech-to-text',
    'Transcribe to captions',
    'captions',
    { audio: media('Speech', ['audio', 'video']), language },
    { source: 'audio', icon: 'captions' },
  ),
  T(
    'Understand',
    'image-analysis',
    'Describe an image',
    'data',
    { image: media('Image', 'image'), question: optional('What should it look for?', 'Question') },
    { panel: false },
  ),
  T(
    'Understand',
    'video-analysis',
    'Describe a video',
    'data',
    { video: media('Video', 'video'), question: optional('What should it look for?', 'Question') },
    { panel: false },
  ),

  T('Voice', 'text-to-speech', 'Text to speech', 'audio', {
    text: prompt('What should be said?', 'Script'),
    voice,
    sample,
    directions: {
      type: 'string',
      title: 'Delivery',
      placeholder: 'Tired, close to a whisper',
      advanced: true,
    },
    language: { ...language, advanced: true },
    speed: {
      type: 'number',
      title: 'Speed',
      minimum: 0.5,
      maximum: 2,
      default: 1,
      step: 0.05,
      advanced: true,
    },
  }),
  T(
    'Voice',
    'speech-edit',
    'Change words',
    'audio',
    {
      audio: media('Speech', ['audio', 'video']),
      original: prompt('Exactly what is said now', 'Now'),
      text: prompt('What it should say', 'Change to'),
      language: { ...language, advanced: true },
    },
    { source: 'audio', panel: false },
  ),
  T(
    'Voice',
    'speech-to-speech',
    'Change a voice',
    'audio',
    { audio: media('Speech', ['audio', 'video']), voice },
    { source: 'audio' },
  ),
  T('Voice', 'realtime', 'Live conversation', 'data', {}, { panel: false }),
  T('Voice', 'voice-clone', 'Clone a voice', 'data', {
    name: { type: 'string', title: 'Name', required: true },
    audio: media('Sample', ['audio', 'video']),
    consent: { type: 'boolean', title: 'The speaker agreed to this', required: true, default: false },
  }),
  T(
    'Voice',
    'dubbing',
    'Dub into a language',
    'audio',
    {
      media: media('Clip', ['audio', 'video']),
      language: { type: 'string', title: 'Into', required: true, placeholder: 'Spanish' },
    },
    { source: 'media' },
  ),

  T('Sound', 'text-to-music', 'Music', 'audio', {
    prompt: prompt('Slow, warm strings that build'),
    duration: seconds(20, 300),
    instrumental: { type: 'boolean', title: 'No vocals', default: true },
    seed,
  }),
  T(
    'Sound',
    'music-edit',
    'Edit music',
    'audio',
    { audio: media('Music', ['audio', 'video']), prompt: prompt('Drop the drums, slower') },
    { source: 'audio' },
  ),
  T('Sound', 'text-to-sound', 'Sound effect', 'audio', {
    prompt: prompt('A heavy door closing in a stone hall'),
    duration: seconds(4, 30),
    seed,
  }),
  T(
    'Sound',
    'video-to-sound',
    'Sound for a video',
    'audio',
    { video: media('Video', 'video'), prompt: optional('Anything it should include') },
    { source: 'video' },
  ),
  T(
    'Sound',
    'stem-separation',
    'Split into stems',
    'audio',
    { audio: media('Sound', ['audio', 'video']) },
    { source: 'audio' },
  ),
  T(
    'Sound',
    'audio-enhance',
    'Clean up speech',
    'audio',
    { audio: media('Sound', ['audio', 'video']) },
    { source: 'audio' },
  ),

  T('Image', 'text-to-image', 'Image', 'image', {
    prompt: prompt('A lighthouse at dusk, film grain'),
    ratio,
    seed,
  }),
  T(
    'Image',
    'image-edit',
    'Edit an image',
    'image',
    {
      image: media('Image', 'image'),
      prompt: prompt('Make it night'),
      reference: { ...media('Reference', 'image', false), advanced: true },
      seed,
    },
    { source: 'image' },
  ),
  T(
    'Image',
    'image-inpaint',
    'Replace part of an image',
    'image',
    {
      image: media('Image', 'image'),
      mask: { type: 'mask', title: 'Area', of: 'image', required: true },
      prompt: prompt('What goes there'),
    },
    { source: 'image' },
  ),
  T(
    'Image',
    'image-outpaint',
    'Extend an image',
    'image',
    {
      image: media('Image', 'image'),
      ratio: { ...ratio, title: 'New shape' },
      prompt: optional('What lies beyond the edges'),
    },
    { source: 'image' },
  ),
  T(
    'Image',
    'image-upscale',
    'Upscale an image',
    'image',
    { image: media('Image', 'image'), scale: factor },
    { source: 'image' },
  ),
  T(
    'Image',
    'background-removal',
    'Remove a background',
    'image',
    { image: media('Image', 'image') },
    { source: 'image' },
  ),
  T(
    'Image',
    'image-to-vector',
    'Image to vector',
    'image',
    { image: media('Image', 'image') },
    { source: 'image' },
  ),

  T('Video', 'text-to-video', 'Video', 'video', {
    prompt: prompt('A slow push in on a lighthouse at dusk'),
    duration: seconds(5, 60),
    ratio,
    audio: { type: 'boolean', title: 'With sound', default: false },
    seed,
  }),
  T('Video', 'image-to-video', 'Animate an image', 'video', {
    image: media('First frame', 'image'),
    last: { ...media('Last frame', 'image', false), advanced: true },
    prompt: optional('What moves'),
    duration: seconds(5, 60),
    seed,
  }),
  T(
    'Video',
    'video-inpaint',
    'Replace part of a video',
    'video',
    {
      video: media('Video', 'video'),
      mask: {
        type: 'mask',
        title: 'Area',
        of: 'video',
        required: true,
        description: 'White where the video should change. A video with the same length and size',
      },
      prompt: { ...prompt('Empty street, no people', 'What goes there'), required: false },
      seed,
    },
    { source: 'video' },
  ),
  T(
    'Video',
    'video-edit',
    'Edit a video',
    'video',
    {
      video: media('Video', 'video'),
      prompt: prompt('Turn it into watercolor'),
      reference: { ...media('Reference', 'image', false), advanced: true },
      seed,
    },
    { source: 'video' },
  ),
  T(
    'Video',
    'video-extend',
    'Extend a video',
    'video',
    {
      video: media('Video', 'video'),
      duration: seconds(4, 30),
      where: {
        type: 'string',
        title: 'Add to',
        enum: [
          { id: 'end', label: 'The end' },
          { id: 'start', label: 'The start' },
        ],
        default: 'end',
      },
      prompt: optional('What happens next'),
    },
    { source: 'video' },
  ),
  T(
    'Video',
    'video-upscale',
    'Upscale a video',
    'video',
    { video: media('Video', 'video'), scale: factor },
    { source: 'video' },
  ),
  T(
    'Video',
    'frame-interpolation',
    'Smooth slow motion',
    'video',
    { video: media('Video', 'video'), factor: { ...factor, title: 'More frames' } },
    { source: 'video' },
  ),
  T(
    'Video',
    'object-removal',
    'Remove an object',
    'video',
    { video: media('Video', 'video'), prompt: prompt('The boom mic', 'What to remove') },
    { source: 'video' },
  ),
  T(
    'Video',
    'video-reframe',
    'Reframe a video',
    'video',
    { video: media('Video', 'video'), ratio: { ...ratio, title: 'New shape' } },
    { source: 'video' },
  ),

  T(
    'People and masks',
    'lip-sync',
    'Lip sync',
    'video',
    { video: media('Video', 'video'), audio: media('Speech', 'audio') },
    { source: 'video' },
  ),
  T('People and masks', 'avatar', 'Talking avatar', 'video', {
    image: media('Portrait', 'image'),
    audio: media('Speech', 'audio', false),
    text: optional('Or type a script', 'Script'),
  }),
  T(
    'People and masks',
    'segmentation',
    'Mask an object',
    'mask',
    { media: media('Clip', ['image', 'video']), prompt: prompt('The dancer', 'What to keep') },
    { source: 'media' },
  ),
  T(
    'People and masks',
    'matting',
    'Cut out the subject',
    'mask',
    { media: media('Clip', ['image', 'video']) },
    { source: 'media' },
  ),
  T('People and masks', 'depth', 'Depth map', 'video', { media: media('Clip', ['image', 'video']) }),
];
const types = new Map(LIST.map((t) => [t.id, t]));
export const modelTypes = (): ModelType[] => [...types.values()];
/** Unknown names are allowed: a host can invent a type just by using it. */
export const modelType = (id: string): ModelType =>
  types.get(id) ?? {
    id,
    label: id.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    group: 'Custom',
    output: 'data',
    inputs: { prompt: { type: 'string', title: 'Prompt', multiline: true } },
    panel: true,
  };
export type ModelTypeDefinition = Omit<Partial<ModelType>, 'inputs'> & {
  id: string;
  inputs?: InputSchema | ZodInputs;
};
export function defineModelType(t: ModelTypeDefinition): void {
  const { inputs, ...rest } = t;
  types.set(t.id, {
    ...modelType(t.id),
    ...rest,
    ...(inputs ? { inputs: isZod(inputs) ? fromZod(inputs, `The inputs of "${t.id}"`).inputs : inputs } : {}),
  });
}
const APART = new Set(['llm', 'realtime', 'embedding', 'moderation', 'speech-to-text']);
/** Whether a type is offered in the Generate panel, rather than somewhere of its own. */
export const inGenerate = (id: string): boolean => modelType(id).panel && !APART.has(id);
