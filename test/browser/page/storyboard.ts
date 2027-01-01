/** A stand-in with a deep Zod schema: a list of shots, each with its own list of pictures and a choice of look. */
import { z } from 'zod';
import { defineProvider, mediaInput, type Provider } from '../../../src/index';
import { mockProviders } from '../../../src/testing';

const shot = z.object({
  prompt: z.string().min(3).meta({ title: 'Prompt', placeholder: 'What happens in this shot' }),
  seconds: z.number().min(1).max(10).default(2).meta({ title: 'Length' }),
  references: z.array(mediaInput('image')).max(4).default([]).meta({ title: 'References' }),
});
export const storyboard = defineProvider({
  id: 'storyboard',
  label: 'Storyboard placeholder',
  description: 'Shows lists and nested settings. No model is called.',
  inputs: z.object({
    shots: z.array(shot).min(1).max(8).meta({ title: 'Shots' }),
    look: z
      .discriminatedUnion('kind', [
        z.object({
          kind: z.literal('preset'),
          name: z.enum(['Film', 'Animation', 'Watercolor']).default('Film').meta({ title: 'Style' }),
        }),
        z.object({
          kind: z.literal('match a picture'),
          picture: mediaInput('image').meta({ title: 'Picture' }),
          strength: z.number().min(0).max(1).default(0.7).meta({ title: 'Strength', step: 0.05 }),
        }),
      ])
      .meta({ title: 'Look' }),
    camera: z
      .object({
        move: z.enum(['Still', 'Push in', 'Pan']).default('Still').meta({ title: 'Move' }),
        lens: z.int().min(12).max(200).default(35).meta({ title: 'Lens', unit: 'mm' }),
      })
      .optional()
      .meta({ title: 'Camera' }),
    weights: z.record(z.string(), z.number()).default({}).meta({ title: 'Weights', advanced: true }),
    options: z.any().optional().meta({ title: 'Other options', advanced: true }),
  }),
  run: ({ shots }, context) =>
    (mockProviders()['text-to-video'] as Provider).run!(
      {
        prompt: shots.map((s) => s.prompt).join(', then '),
        duration: Math.min(
          20,
          shots.reduce((n, s) => n + s.seconds, 0),
        ),
      },
      context,
    ),
});
