import type { Mixframe } from '../../editor/sdk';

export function dialoguePanels(sdk: Mixframe): void {
  const { providers } = sdk;
  const D = sdk.dialogue;
  const clips = {
    type: 'array',
    items: { type: 'integer' },
    description: 'Clips to copy the voice from. Default: the selection',
  } as const;

  sdk.commands.register({
    id: 'dialogue.say',
    title: 'New line in this voice',
    category: 'dialogue',
    description:
      'Speaks a line in the voice of a clip, or in a voice by id, and puts it on the timeline. Copying a voice needs a person to have confirmed, in this project, that the speaker agreed.',
    params: {
      text: { type: 'string' },
      clips,
      voice: { type: 'string', description: 'A voice id from voice.list, instead of clips' },
      where: { type: 'string', enum: ['playhead', 'after', 'over'] },
      at: { type: 'number', minimum: 0 },
      directions: { type: 'string' },
      provider: { type: 'string' },
    },
    enabled: () =>
      D.speakers.length
        ? D.heard().length > 0 || 'Select a clip with speech first'
        : 'No speech model is connected',
    run: async (o, { signal }) => {
      if (!o.text) {
        D.show('say');
        return null;
      }
      return D.say({ ...o, signal } as never);
    },
  });
  sdk.commands.register({
    id: 'dialogue.edit',
    title: 'Change the words',
    category: 'dialogue',
    description:
      'Changes some of the words in a spoken clip and leaves the rest alone. `original` is exactly what is said now.',
    params: {
      clip: { type: 'integer' },
      original: { type: 'string' },
      text: { type: 'string' },
      provider: { type: 'string' },
    },
    enabled: () =>
      D.editors.length
        ? D.heard().length > 0 || 'Select a clip with speech first'
        : 'No connected model can change words',
    run: async (o, { signal }) => {
      if (!o.text) {
        D.show('edit');
        return null;
      }
      return D.edit({ ...o, original: o.original ?? D.words(o.clip ?? D.heard()[0]!), signal } as never);
    },
  });
  sdk.commands.register({
    id: 'voice.list',
    title: 'List the voices',
    category: 'dialogue',
    hidden: true,
    description: 'The voices a speech model can use, by id.',
    params: { provider: { type: 'string' } },
    run: async ({ provider }) =>
      D.speakers.length
        ? sdk.voices.for(provider ? providers.get('text-to-speech', provider) : D.speakers[0]!)
        : [],
  });
  sdk.commands.register({
    id: 'voice.manage',
    title: 'Voices',
    category: 'dialogue',
    params: {},
    enabled: () => D.speakers.length > 0 || 'No speech model is connected',
    run: () => {
      D.state.voices = { type: 'text-to-speech', provider: D.speakers[0]!.id };
    },
  });
  sdk.commands.register({
    id: 'captions.read',
    title: 'Read the captions out loud',
    category: 'dialogue',
    hidden: true,
    description: 'Speaks every caption at its own time.',
    params: { voice: { type: 'string' }, provider: { type: 'string' } },
    required: ['voice'],
    run: async (o, { signal }) => D.narrate({ ...o, signal } as never),
  });
}
