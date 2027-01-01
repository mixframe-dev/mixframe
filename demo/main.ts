import { start } from './start';
import { startImage } from './start-image';
import { startSuite } from './start-suite';

/** Set when the dev server was started with `AI_BASE_URL`. */
declare const __AI__: boolean;
const models = __AI__ ? { openai: '/api/ai' } : {};
/** `?app=video` and `?app=image` open one editor alone, the way the component does by itself. */
const app = new URLSearchParams(location.search).get('app');
await (app === 'video' ? start(models) : app === 'image' ? startImage(models) : startSuite(models));
