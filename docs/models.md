# Connecting models

There are four ways, and they mix:

1. **A cloud service with one key**: OpenAI, Anthropic, Google Gemini, Hugging Face, OpenRouter or LiteLLM. Below.
2. **An API shaped like OpenAI's.** [One address, and a line for each service](#an-api-shaped-like-openais).
3. **Your own functions**, for everything else: [any type, any vendor](#types).
4. **On the person's computer**, for speech and captions: [speech.md](./speech.md).

All of this works without the editor too, in other apps and on servers: [`@mixframe/sdk/inference`](inference.md).

## Cloud services with one key

```js
await Mixframe.create('#editor', { connections: true });
```

**Project ▸ AI models…** lets people connect services with a key, then pick a model for each purpose from all of them together: this one for images, that one for speech. Each purpose starts with a recommended model. Typing searches everything a service has, and all of Hugging Face, Spaces included. The matching buttons appear at once.

| | Needs | Assistant | Captions | Speech | Images, changing images | Video, animating images | Music |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `openai` | A key | Yes | Yes | Until 6 January 2027 | Yes | | |
| `anthropic` | A key | Yes | | | | | |
| `gemini` | A key | Yes | Yes | Yes | Yes | Yes | Yes |
| `huggingface` | A token that may call Inference Providers | Yes | Yes | Yes | Yes | Yes | Yes |
| `openrouter` | A key | Yes | Yes | Yes | Yes | Yes | |
| `litellm` | The address of your gateway, and a key | Yes | Yes | Yes | Yes | Yes | |

What is on offer depends on the service on that day. Not every transcription model gives a time for each word; without them, words are spread evenly over their line. The service bills whoever the key belongs to.

```js
connections: {
  services: ['openai', 'gemini'],                    // default: all of them
  purposes: ['chat', 'transcription', 'image'],      // also speech, imageEdit, video, videoFromImage, music
  keep: 'session',                                   // until the tab closes. Default 'browser', or { load, save }
}
```

Keys are kept in the person's browser and go only to that service. Any script on the page can read them there, so give `keep` functions of your own to hold them elsewhere.

To choose the models yourself, for a gateway of yours or an internal tool:

```js
cloud: { service: 'litellm', baseURL: '/api/litellm', models: { chat: 'my-llm', transcription: 'whisper', image: ['fast', 'best'] } }
```

Leave `models` out to use the recommended ones. People see neither keys nor settings unless `connections` is on.

An `apiKey` given here can be read by everyone who opens the page. For the public, put it on a server: `baseURL` works for every service, and [`openaiProxy`](#an-api-shaped-like-openais) keeps keys and limits. A LiteLLM gateway on another domain has to allow yours with CORS. `cloudProviders(connection)` gives the same as providers.

Behind this is the [AI SDK](https://ai-sdk.dev). It knows how each company wants to be asked, and updating it brings new models and changes. It is loaded the first time a model is used. Hugging Face's images, video and sound go through Hugging Face's own library, since the AI SDK only has its text models.

OpenAI and Google don't publish what each model takes, so that comes from OpenRouter's public list, whoever runs the model and without an account there. A content security policy has to allow `openrouter.ai` in `connect-src`.

### What a model takes

Whatever the service, the editor knows a model as one list of fields, and draws the form and makes the request from that list alone:

```js
{ by: 'fal-ai', fields: [
  { name: 'prompt', kind: 'text', required: true },
  { name: 'image_urls', kind: 'image', list: true, most: 4 },
  { name: 'duration', kind: 'integer', choices: [5, 10], default: 5 },
  { name: 'loras', kind: 'other', skip: true },
] }
```

`kind` is `text`, `number`, `integer`, `boolean`, `image`, `video`, `audio` or `other`. A field can also have `minimum`, `maximum`, `title` and `about`. The list is found like this, the first that has an answer:

1. **The model itself**, asked while the editor runs: the company that runs it, the Space, or OpenRouter's list.
2. **`fields` in the list of models**, for when it can't be asked. They are added to what is usual.
3. **What is usual** for that kind of model. The editor says that this is a guess.

Then `fix` from the list of models goes over it. It always wins, so it is how you put right what a model has wrong about itself:

```json
{ "id": "some/film", "fields": { "duration": { "kind": "integer", "choices": [5, 10] } }, "fix": { "resolution": { "default": "1080p" }, "seed": null } }
```

Both name a field and give only what is different. `null` takes a setting away, and a new name adds one. Names are the model's own, except for the services that go through the AI SDK, OpenAI, Google and OpenRouter. There `prompt`, `image`, `last`, `references`, `videos`, `sounds`, `duration` and `ratio` mean the same for all of them, and everything else is sent as that company's own setting.

A setting that no control fits, such as a list of objects, is never dropped in silence. People see its name under “Can't be set here”, and when the model can't do without it, it is asked for as JSON.

### Hugging Face

One token runs open models in two ways, and neither needs an account anywhere else.

**Through the router.** Hugging Face hands the request to a company that runs the model and puts it on your Hugging Face bill. When a model is chosen, the editor reads what it takes where it runs, and makes the form and the request from that: how many pictures, a last frame, a sound to follow, lengths, sizes, every setting with its limits. Nothing about a model is written down in the editor. fal, WaveSpeed and Replicate publish such descriptions for anyone to read, without an account. Models that others run get the settings such models usually have, or you [add a reader](inference.md#who-runs-a-hugging-face-model) for that company.

The same model can take other things at each company, so a form always belongs to both, and the request goes to the company the form came from. If it is down the job fails: it never moves elsewhere unasked, since settings and prices differ. People choose with **Run by**, and you with the company's name after the model: `MiniMaxAI/MiniMax-H3:wavespeed`.

All of it is asked while the editor runs, from the page itself: fal and Spaces directly, WaveSpeed and Replicate by way of Hugging Face, with the same token. Nothing is prepared beforehand.

**Spaces.** A Space is an app that runs on Hugging Face's own computers. It is often the first place where a new model works, and with everything the model can do. Each one describes its functions, so any Space made with Gradio that makes a picture, a video or a sound can be used. Paste its link where you choose a model, or name it:

```js
cloud: { service: 'huggingface', apiKey, models: { video: ['MiniMaxAI/MiniMax-H3', 'spaces/multimodalart/minimax-h3-reference'] } }
```

Add a function's name to pick one yourself: `spaces/owner/name/function`. Otherwise it is the one that makes the right kind of file and asks the most.

- Many Spaces share free GPUs, with a daily allowance for each Hugging Face account. Anyone's Space can change, pause or have a line. For a product, duplicate it to your own account, on hardware you choose, and name your copy.
- A Space is somebody's program. It gets what you send it, but never the token: Hugging Face gives the editor a pass for that one Space.
- The token needs the permission to call Inference Providers. For private Spaces it also has to be able to read them.
- A content security policy has to allow `huggingface.co`, `*.huggingface.co`, `*.hf.space` and `api.fal.ai` in `connect-src`.

Descriptions are read again each time the editor starts, and kept with the connection.

### Any model of the AI SDK

Every company it supports works, not only the ones above:

```js
import { aiProvider } from '@mixframe/sdk';
import { createGoogle } from '@ai-sdk/google';

const google = createGoogle({ baseURL: '/api/google' });
providers: { 'text-to-image': aiProvider('text-to-image', google.image('gemini-nano-banana-3')) }
```

For pictures and video, say what the model takes with `{ takes: { by: 'me', fields: [ … ] }, company: 'google' }` as a third argument, in [the same form](#what-a-model-takes) as everywhere else. The types are `llm`, `speech-to-text`, `text-to-speech`, `text-to-image`, `image-edit`, `text-to-video` and `image-to-video`.

### Which models come first

[`src/providers/models.json`](../src/ai/registry/models.json) lists the best models for each service and purpose, best first. The first one is chosen when someone connects, and the rest come first in the list, before everything else the service has. For Hugging Face these are open models.

```json
{ "services": { "gemini": { "image": [{ "id": "gemini-nano-banana-3", "label": "Nano Banana 3", "note": "Fast" }] } } }
```

| | |
| --- | --- |
| `id`, `label`, `note` | The service's name for it, and how it is listed |
| `voices` | What speech models can sound like |
| `fields`, `fix` | [What it takes](#what-a-model-takes): for when it can't be asked, and corrections that always win |
| `until` | The day the service stops running it. From then on it isn't offered |
| `soon` | Not run there yet. It appears by itself once the service says it is |
| `{ "only": true, "models": [] }` instead of a list | Offer nothing else for this purpose |

A model the key can't use is left out. Change the list without touching the package:

```js
models: { services: { openai: { chat: [{ id: 'gpt-6.1-terra' }] } } },   // replaces that one purpose
models: (ours) => { delete ours.services.openrouter; return ours; },      // or start from ours
models: await (await fetch('/models.json')).json(),                      // or keep it on your server
```

## An API shaped like OpenAI's

Many companies and most self-hosted servers answer the same requests. Name the address and which model does what:

```js
await Mixframe.create('#editor', {
  openai: {
    baseURL: '/api/ai',
    models: {
      chat: 'my-llm',
      speech: { model: 'my-tts', voices: ['nova', 'onyx'] },
      transcription: 'whisper-1',
      image: 'my-image-model', imageEdit: 'my-image-model',
      video: 'my-video-model',
      music: { model: 'my-music-model', path: '/audio/music' },
    },
  },
});
```

`openai` also takes a list, for services from different companies. **Keep keys off the page.** This is the whole backend:

```js
import { openaiProxy, toNode } from '@mixframe/sdk/server';
app.use(toNode(openaiProxy({
  basePath: '/api/ai',
  authorize: async (request) => userOf(request),          // { id }, or null to refuse
  upstream: [{ baseURL: 'https://api.example.com/v1', apiKey: process.env.KEY, models: { speech: 'my-tts', image: 'my-image-model' } }],
  allow: (user, { service, model }) => user.credits > 0 || 'You have no credits left',
})));
```

Then the page needs one word, because the proxy says what it has: `openai: '/api/ai'`. It forwards only these services, and only the models you name. `params` stay on the server, and nobody can follow another person's job.

| Service | Request | Becomes |
| --- | --- | --- |
| `chat` | `POST /chat/completions`, streamed, with tools | The assistant |
| `speech` | `POST /audio/speech` | Text to speech |
| `transcription` | `POST /audio/transcriptions`, `verbose_json` with word times | Automatic captions |
| `image`, `imageEdit` | `POST /images/generations`, `/images/edits` | Pictures, edits, painting over a part |
| `video`, `videoEdit`, `videoExtend` | `POST /videos`, `/videos/edits`, `/videos/extensions`, then `GET /videos/{id}` and `/content` | Video from text or a picture, edits, longer clips |
| `embedding`, `moderation` | `POST /embeddings`, `/moderations` | For your code |
| `music`, `sound`, `musicEdit`, `speechEdit` | `POST /audio/music`, `/audio/sounds`, `/audio/music/edits`, `/audio/speech/edits` | **Not part of OpenAI's API**, which has nothing for these. They follow its habits, and `path` points them elsewhere |

Any service may answer with the file, with `data: [{ b64_json }]` or `[{ url }]`, or with `{ id, status }`, which is then asked about until it is done.

Each model is a name or `{ model, label, path, params, inputs, voices, clone, format, sizes }`. `inputs` adds questions to the form, sent under their own names. For speech, `voices` is a list, or `'list'` to ask `GET /audio/voices`. `clone: { field: 'speaker_audio_base64' }` sends a recording inside the request; `clone: 'voices'` saves it through `POST /audio/voices` first.

The requests are checked against OpenAI's published description of 29 December 2026. By then OpenAI had closed its own video API and was about to close its speech models, so expect other companies behind those two.

## Your own functions

The editor knows *types* of model, not vendors. You connect each type to a function or an address, and the matching buttons, forms and assistant tools appear. A type with nothing connected stays hidden, and so does what needs it: the Generate panel, the Assistant, the entries in right-click menus and the command palette.

```js
const editor = await Mixframe.create('#editor', {
  providers: {
    'text-to-image': [
      { id: 'fast', label: 'Fast', run: async (input, { signal, progress }) => ({ outputs: [{ uri: await makeImage(input.prompt, signal), mimeType: 'image/png' }] }) },
      { id: 'best', label: 'Best', endpoint: '/api/ai/run', inputs: { prompt: { type: 'string', required: true, multiline: true }, steps: { type: 'integer', minimum: 1, maximum: 50, default: 20, advanced: true } } },
    ],
    'text-to-video': { id: 'video', endpoint: '/api/ai/run' },
    llm: { id: 'assistant', endpoint: '/api/ai/run' },
  },
});
const remove = editor.providers.register('text-to-music', { id: 'music', run }); // any time
remove();
```

With several providers for a type, people choose in the panel, and code can pass `{ provider: 'best' }`.

## Types

| | |
| --- | --- |
| Language | `llm`, `embedding`, `moderation` |
| Understand | `speech-to-text`, `image-analysis`, `video-analysis` |
| Voice | `text-to-speech`, `speech-edit`, `speech-to-speech`, `realtime`, `voice-clone`, `dubbing` |
| Sound | `text-to-music`, `music-edit`, `text-to-sound`, `video-to-sound`, `stem-separation`, `audio-enhance` |
| Image | `text-to-image`, `image-edit`, `image-inpaint`, `image-outpaint`, `image-upscale`, `background-removal`, `image-to-vector` |
| Video | `text-to-video`, `image-to-video`, `video-edit`, `video-inpaint`, `video-extend`, `video-upscale`, `frame-interpolation`, `object-removal`, `video-reframe` |
| People and masks | `lip-sync`, `avatar`, `segmentation`, `matting`, `depth` |

`embedding` and `moderation` have no interface; your code calls them through `editor.providers.run`. Add your own with `defineModelType({ id: 'sketch-to-image', label: 'Sketch to image', group: 'Image', output: 'image', inputs })`.

## A provider

| | |
| --- | --- |
| `id`, `label`, `description` | How it is listed |
| `run(input, context)` or `endpoint` | How it runs. With neither, it goes to your `jobs.run` queue |
| `inputs` | The questions to ask, as plain fields or a Zod object. Without it, the type's usual ones |
| `limits` | `maxDuration` in seconds, `maxBytes`, `mimeTypes`; checked before anything is sent |
| `estimate(input)` | `{ amount, unit }`, shown beside the button |
| `headers` | An object or function, sent with `endpoint` |
| `voices`, `clones` | For speech: the voices it has, as a list or a function; and whether it can copy one, which arrives as `input.sample` |
| `warm({ signal, progress })` | Get ready before the first run. `editor.providers.warm(type)` calls it |
| `setup()` | `{ bytes, about }` when something has to be downloaded first. People are asked |
| `local`, `metered` | It runs on this computer; it costs money each time, so it never runs in the background unless you name it |
| `concurrency`, `retries`, `timeout` | 4 at once, 2 extra tries after a passing failure, no limit in seconds |

`context` has `signal`, `progress(0..1, message)`, `text(delta)` for streaming, and `remember(state)`, which saves something with the clip so a long job is picked up after a reload; it comes back as `context.resume`.

### Inputs with Zod

`defineProvider` types `input` from the schema:

```ts
import { z } from 'zod'; // version 4
import { defineProvider, mediaInput } from '@mixframe/sdk';

const image = defineProvider({
  id: 'mine',
  inputs: z.object({
    prompt: z.string().min(3).meta({ title: 'Prompt', multiline: true }),
    style: z.enum(['photo', 'ink']).default('photo').meta({ labels: { ink: 'Ink drawing' } }),
    steps: z.int().min(1).max(50).default(20).meta({ advanced: true }),
    reference: mediaInput('image').optional().meta({ title: 'Reference' }),
  }).refine((v) => v.style !== 'ink' || v.reference, { path: ['reference'], message: 'Ink needs a reference' }),
  run: async ({ prompt, style, steps, reference }) => ({ outputs: [{ uri: await draw(prompt, style, steps, reference?.uri) }] }),
});
```

The form is drawn from it, and Zod checks every value before a job starts: refinements and transforms run, and the message appears in the editor. `maskInput('image')` is a painted area over another field. `.meta()` takes `title`, `description`, `labels`, `multiline`, `placeholder`, `advanced`, `unit` and `step`; put it last. A checkbox that has to be checked is `z.literal(true)`.

Schemas can go as deep as you like:

| Zod | In the form |
| --- | --- |
| `z.object`, `.and()` | A titled group. An optional one is added and left out with a button |
| `z.array`, with `.min` and `.max` | A list to add to, reorder and remove from. `z.array(mediaInput('image'))` takes several files |
| `colorInput()` | A color, as `#rrggbb` |
| `z.discriminatedUnion`, `z.union` | A choice of shape, then its fields |
| `z.record` | Named values, or one field per key when the keys are an enum |
| Tuples, `z.any`, and a recursive shape's inner levels | A JSON box |

Messages say where: "Scene 2, Prompt: Too small". Files are found, uploaded and passed on wherever they sit. The assistant gets the whole schema. Checks must be synchronous. With `connectBackend`, only the plain fields reach the page, and Zod checks again on the server. `defineModelType` and plugin `settings` take Zod for the form only.

### Plain fields

Fields are `string`, `number`, `integer`, `boolean`, `media` and `mask`, with `title`, `default`, `required`, `enum`, `minimum`, `maximum`, `step`, `multiline`, `accept` and `advanced`. `object` has `fields`, `array` and `record` have `items` (and `minItems`, `maxItems` for lists), `union` has `options: [{ label, field }]`, and `json` takes anything. Media arrives as `{ uri, mimeType, duration, start, end, width, height, blob? }`; `start` and `end` mark the part of the file the clip uses.

**Return** `{ outputs?, text?, data?, toolCalls?, cost?, model? }`. Each output is `{ uri | blob | base64, mimeType, width?, height?, duration? }`; sizes are read from the file when missing. For video and sound, return either the used part or the whole file: the editor goes by whichever length matches. Speech to text returns `data.words` or `data.segments` as `[{ text, start, end }]`, in seconds from `start`. Masks are white where the picture shows, or set `data.mode` to `alpha`.

Throw `ProviderError` with a message for people. `{ retryable: true }` asks for another try.

## Endpoints

An `endpoint` gets `POST { type, provider, input }`. Files that exist only in the browser make it multipart: a `request` part with that JSON, plus one part per file, referred to as `{ "uri": "file:file0" }`. Answer with any of:

| Answer | Meaning |
| --- | --- |
| 200 with JSON | The result above |
| 200 with a media type | That file is the result |
| 202 `{ job: { statusUrl } }` | Polled until `{ job: { status: "done", result } }` or `"failed"` with `error`. Include `progress` and `message` if you have them. `DELETE` on the address cancels |
| `text/event-stream` | Events `progress {value, message}`, `text {delta}`, then `result` or `error {message, retryable}` |

Errors are `{ error: { message, code } }`. 408, 429 and 5xx are retried, honoring `Retry-After`. You don't have to write this yourself: [the server package](./backend.md) speaks it.

## Language models

An `llm` provider receives `{ system, messages, tools, run }` and returns `{ text, toolCalls: [{ id, name, input }] }` for one turn. The editor runs the tools and calls again. A service with its own tool loop can call `run(name, input)` instead and return only text. [`examples/`](../examples) has two adapters to copy, for the two common request formats.

`realtime` providers implement `connect({ microphone, system, tools, run, onText, onState, onClose, signal })` and return `{ close() }`. The editor opens the microphone and shows the conversation; your code owns the connection and plays the voice.

## In code

```js
const { done, job } = await editor.generator.start('video-upscale', { video: String(clipId), scale: 2 });
job.cancel();                       // or
const { clips } = await done;
editor.generator.provenance(clip);  // type, provider, model, input, cost, original
await editor.generator.again(clip, { prompt: 'Warmer' });
editor.generator.restore(clip);
```

A media field takes a clip id, `"frame"` for the picture at the playhead, an address, or `{ uri, blob }`. Finishing a job joins the undo step that started it.

## Checking a provider

```sh
npx @mixframe/sdk check-provider text-to-image ./my-provider.js --cancel
```

This makes a real call. In tests, use `checkProvider` from `@mixframe/sdk/testing`, which also has `mockProviders()` (clearly labeled placeholders that cost nothing) and `scriptedModel()`.

## Trying your keys

Copy `.env.example` to `.env`, fill in the keys you have, and run `npm run test:live`. It checks keys, model lists and forms, and spends nothing. `npm run test:live -- --spend` also makes one short answer, image, sentence and transcript with each service. Add `--video` or `--music` for those. The report, `live-out/report.md`, holds no keys.

## Removing backgrounds on this computer

`cutout: { browser: true }` offers it in the image editor. The model (IS-Net, Apache 2.0, about 44 MB) is downloaded when it is first used, after asking, and the picture doesn't leave the page. `browser` also takes `{ model, models, runtime, device }`, to use your own copy of the files or another model. Any connected `background-removal` provider works as well.
