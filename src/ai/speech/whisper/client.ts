/** Starts the thread Whisper runs on. Built into `vendor/whisper.js` by `npm run build:whisper`. */
import Listener from './worker?worker&inline';
export const start = (): Worker => new Listener({ name: 'whisper' });
