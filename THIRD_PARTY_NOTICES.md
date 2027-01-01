# Third-party software

Installed as dependencies, and included in `dist/mixframe.standalone.js`. The AI SDK (`ai`, `@ai-sdk/*`, `@openrouter/ai-sdk-provider`) is in `dist/mixframe.models.js` instead.

| Package | Version | License |
| --- | --- | --- |
| [@miraiclip/core](https://www.npmjs.com/package/@miraiclip/core) | 0.13.0 | MIT |
| [@miraiclip/renderer](https://www.npmjs.com/package/@miraiclip/renderer) | 0.21.0 | MIT |
| [pixi.js](https://www.npmjs.com/package/pixi.js) | 8.24.0 | MIT |
| [mediabunny](https://www.npmjs.com/package/mediabunny) | 1.66.8 | MPL-2.0 |
| [@mediabunny/aac-encoder](https://www.npmjs.com/package/@mediabunny/aac-encoder) | 1.66.8 | MPL-2.0 |
| [@mediabunny/mp3-encoder](https://www.npmjs.com/package/@mediabunny/mp3-encoder) | 1.66.8 | MPL-2.0 |
| [lottie-web](https://www.npmjs.com/package/lottie-web) | 5.13.0 | MIT |
| [ag-psd](https://www.npmjs.com/package/ag-psd) | 34.4.5 | MIT |
| [gifenc](https://www.npmjs.com/package/gifenc) | 1.0.3 | MIT |
| [@huggingface/inference](https://www.npmjs.com/package/@huggingface/inference) | 4.14.3 | MIT |
| [@gradio/client](https://www.npmjs.com/package/@gradio/client) | 2.9.0 | ISC |
| [path-bool](https://www.npmjs.com/package/path-bool) | 1.0.5 | MIT |
| [gl-matrix](https://www.npmjs.com/package/gl-matrix) | 3.4.4 | MIT |
| [vue](https://www.npmjs.com/package/vue) | 3.5.48 | MIT |
| [zod](https://www.npmjs.com/package/zod) | 4.6.7 | MIT |
| [ai](https://www.npmjs.com/package/ai) | 7.1.23 | Apache-2.0 |
| [@ai-sdk/openai](https://www.npmjs.com/package/@ai-sdk/openai) | 4.0.145 | Apache-2.0 |
| [@ai-sdk/anthropic](https://www.npmjs.com/package/@ai-sdk/anthropic) | 4.0.129 | Apache-2.0 |
| [@ai-sdk/google](https://www.npmjs.com/package/@ai-sdk/google) | 4.0.150 | Apache-2.0 |
| [@ai-sdk/openai-compatible](https://www.npmjs.com/package/@ai-sdk/openai-compatible) | 3.0.112 | Apache-2.0 |
| [@openrouter/ai-sdk-provider](https://www.npmjs.com/package/@openrouter/ai-sdk-provider) | 3.1.0 | Apache-2.0 |

Mediabunny and its AAC and MP3 encoders are under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/) and are used unmodified. Their source is available from the npm packages above. The AAC encoder contains FFmpeg code compiled to WebAssembly; see its package for details.

The MP3 encoder contains the [LAME MP3 Encoder](https://lame.sourceforge.io/) compiled to WebAssembly, under the LGPL. It is loaded only when an MP3 is exported.

## Adobe Spectrum 2 icons

Copyright Adobe. Licensed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0), from `@adobe/spectrum-css-workflow-icons`. The color attribute was changed to `currentColor`. They are in `src/ui/spectrum.ts`. Adobe and Spectrum are trademarks of Adobe. This project is not affiliated with Adobe.

## Inter

Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter). Licensed under the SIL Open Font License, Version 1.1 (https://openfontlicense.org), from `@fontsource-variable/inter`. The Latin part of the variable font is embedded, in `src/ui/font.ts`.

## Whisper in the browser

`dist/mixframe.whisper.js` and the matching chunk of `dist/index.js` contain:

- [Transformers.js](https://github.com/huggingface/transformers.js) 4.4.0, Copyright Hugging Face, under the Apache License 2.0
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1, Copyright (c) Microsoft Corporation, under the MIT License. Its WebAssembly files are not included; they are downloaded when first used.

The Whisper models are not included. They are by OpenAI and are downloaded when first used; see the page of each model for its license.

## ZONOS3-Mini

Copyright (c) 2026 Zyphra, Inc.

- `dist/mixframe.speech.js` and the matching chunk of `dist/index.js` hold its [browser engine](https://github.com/Zyphra/ZONOS3-Mini/tree/main/servers/web), under the MIT License. The only change is that its workers are part of the same file. Parts of the project come from other authors; see its [NOTICE](https://github.com/Zyphra/ZONOS3-Mini/blob/main/NOTICE).
- The 27 library voices are nine-second excerpts of its default voices, converted to MP3.
- The model itself is not included. It is downloaded when someone first uses it, and is under the Apache License 2.0.
