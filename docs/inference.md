# Models without the editor

Part of the same package, as `@mixframe/sdk/inference`. It has nothing of the editor in it, so other apps and servers can use it alone.

Any AI model with one set of calls: find it, get the form it needs, run it. In a page or on a server, with any framework or none.

- **Services:** Hugging Face (models and Spaces), OpenAI, Anthropic, Google Gemini, OpenRouter, LiteLLM, and any API shaped like OpenAI's.
- **Jobs:** language models, images, changing images, video, animating images, speech, music, transcription.
- **Forms from the model itself.** Models take different things: one picture or ten, a last frame, a sound to follow. It reads what a model says it takes and gives you plain fields with their limits. Nothing about a model is written down in your app.

```js
import { createInference } from '@mixframe/sdk/inference';

const ai = createInference({ connections: { service: 'huggingface', apiKey: process.env.HF_TOKEN } });
await ai.ready;

const result = await ai.run('image', { prompt: 'A lighthouse at dusk' });
result.outputs[0].blob;
```

## Choosing models

Every service starts with a good model for each job.

```js
await ai.search('video', 'wan');                 // in every connected service
await ai.offers('huggingface', 'image');         // what one has, the recommended first
await ai.choose('openai', 'image', 'gpt-image-2.6-sunburst');
await ai.choose('huggingface', 'video', 'MiniMaxAI/MiniMax-H3');
await ai.choose('huggingface', 'music', 'spaces/owner/name');    // a Space
ai.using('video');                               // { service, id, label, … }
```

What a model takes is looked up while your app runs. Hugging Face models and Spaces describe themselves. For the closed ones it comes from OpenRouter's public list, whoever runs them, and from `models.json` for a model that isn't in it.

Jobs are `chat`, `image`, `imageEdit`, `video`, `videoFromImage`, `speech`, `music` and `transcription`.

## Forms

```js
ai.form('video');
// { prompt: { type: 'string', … }, image: { type: 'media', accept: 'image' }, duration: { type: 'integer', minimum: 5, maximum: 15 }, … }

toJsonSchema(ai.form('video'));                  // for agents, tools and form builders
```

Give `run` what was filled in. Files are `{ uri }` or `{ uri: '', blob }`. What doesn't fit is refused before anything is sent.

`form` is made from [one list of fields](models.md#what-a-model-takes). `about` says where that list came from:

```js
ai.about('video');   // { from: 'fal', sure: true, left: ['Loras'] }: `sure` is false for a guess, `left` can't be set in a form
```

## Who runs a Hugging Face model

Hugging Face passes requests to several companies, and **the same model can take other things at each**. So a form always belongs to a model *and* the company that runs it, and the request goes to that same one. If it is down, the run fails; it never moves elsewhere unasked, since settings and prices differ.

```js
await ai.hosts('huggingface', 'video');          // { now: null, all: [{ id: 'fal-ai', … }, { id: 'wavespeed', … }] }
await ai.host('huggingface', 'video', 'wavespeed');
```

Each company says what its models take in a way of its own, so each has a small reader. fal, WaveSpeed and Replicate have one. Models of all others run too, with the settings such models usually have, or you add a reader:

```js
import { inputReaders } from '@mixframe/sdk/inference';
// `through` asks the company by way of Hugging Face, which a page may do where the company's own site would refuse it.
inputReaders['some-company'] = async (address, through, signal) => [{ name: 'prompt', kind: 'text', required: true }];
```

All of this is asked while your app runs. Nothing is prepared beforehand.

## Spaces

Any Space made with Gradio that makes a picture, a video or a sound, if its functions can be used from outside. The token never goes to a Space, which is somebody else's program: it gets a pass for that one Space.

## In a page

```js
const ai = createInference({ keep: 'browser' });  // or 'session', or { load, save }
await ai.load();
await ai.connect('openai', keyFromThePerson);     // checks the key and picks a model for each job
```

`ai.state` holds the connections and what was found. Make it reactive with your framework's own tool: subclass `Inference` and give it a reactive `state`, or listen with `ai.providers.onChange`.

A key in a page can be read by any script on it. For keys of your own, run this on your server, or give a connection a `baseURL` of yours.

## On a server

Node 20.19 or later. Sound is sent as it is: cutting and converting it needs a browser.

## Your own models

```js
ai.providers.register('text-to-image', { id: 'mine', label: 'Mine', inputs: { prompt: { type: 'string', required: true } }, run: async (input, { signal, progress }) => ({ outputs: [{ blob }] }) });
```

`aiProvider(type, model)` makes one from any model of the [AI SDK](https://ai-sdk.dev), which is also what runs most services here.
