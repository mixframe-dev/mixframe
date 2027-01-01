`zonos.js` is the in-browser engine of ZONOS3-Mini, MIT, Copyright (c) 2026 Zyphra, Inc.
Built from `servers/web` of https://github.com/Zyphra/ZONOS3-Mini at 9d9dfaae33f8b8303f22966e7b047fb976f261b2 with one change:
its two workers are inlined (`?worker&inline`), so it is a single file. To update: apply the same change to `src/client.ts`, run `vite build`, copy `dist/engine.js`.
The model weights are not part of it. They are Apache 2.0 and come from the address in `speech.models`.

`whisper.js` is the thread that runs Whisper and the model that cuts out pictures: `src/speech/whisper/worker.ts` with Transformers.js (Apache 2.0) and ONNX Runtime Web (MIT), in one file.
Made by `npm run build:whisper`; run it again after changing the thread or updating `@huggingface/transformers`. No model is part of it.
