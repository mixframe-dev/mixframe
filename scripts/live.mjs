/**
 * Tries the AI services with real keys. Free unless told otherwise:
 *   npm run test:live                      keys, model lists, forms and who runs what
 *   npm run test:live -- --spend           also one short answer, small image, sentence and transcript from each service
 *   npm run test:live -- --spend --video   also one short video (the expensive part), and --music for music
 *   --only huggingface,openai              only these services
 * Keys are read from .env and never printed. The report goes to live-out/report.md, next to what was made.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';

process.chdir(new URL('..', import.meta.url).pathname);
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}
const has = (f) => process.argv.includes(`--${f}`);
const only = process.argv[process.argv.indexOf('--only') + 1]?.split(',');
const env = process.env;
const KEYS = {
  huggingface: env.HF_TOKEN,
  openai: env.OPENAI_API_KEY,
  anthropic: env.ANTHROPIC_API_KEY,
  gemini: env.GEMINI_API_KEY,
  openrouter: env.OPENROUTER_API_KEY,
  litellm: env.LITELLM_API_KEY,
};
const services = Object.keys(KEYS).filter(
  (s) => (s === 'litellm' ? env.LITELLM_URL : KEYS[s]) && (!has('only') || only?.includes(s)),
);
/** Nothing secret in the report, whatever a service answers. */
const safe = (s) =>
  Object.values(KEYS)
    .filter(Boolean)
    .reduce((t, k) => t.replaceAll(k, '***'), String(s))
    .replace(/\b(sk-|hf_|AIza|r8_)[\w-]{8,}/g, '***')
    .replace(/\s+/g, ' ')
    .slice(0, 300);
const lines = [];
const say = (s) => {
  const t = safe(s);
  lines.push(t);
  console.log(t);
};
let failed = 0;
const step = async (name, f) => {
  const at = Date.now();
  try {
    const r = await f();
    say(`- ok: ${name}${r ? `: ${r}` : ''} (${((Date.now() - at) / 1000).toFixed(1)} s)`);
    return true;
  } catch (e) {
    failed++;
    say(`- FAILED: ${name}: ${e.message}`);
    return false;
  }
};
if (!services.length) {
  console.log('No keys found. Copy .env.example to .env and fill in the ones you have.');
  process.exit(1);
}

// Which answers came from where, to see whether pages could get them too.
const real = globalThis.fetch;
const seen = [];
globalThis.fetch = async (u, i) => {
  const r = await real(u, i);
  const url = new URL(u?.url ?? String(u));
  seen.push({ at: url.host + url.pathname, status: r.status });
  return r;
};
const server = await createServer({
  configFile: false,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true },
});
mkdirSync('live-out', { recursive: true });
try {
  const { createInference } = await server.ssrLoadModule('/src/inference.entry.ts');
  const CHEAP = {
    huggingface: { image: 'Tongyi-MAI/Z-Image-Turbo' },
    openai: { chat: 'gpt-6-luna', image: 'gpt-image-2.6-flare' },
    anthropic: { chat: 'claude-haiku-5-5' },
    openrouter: { image: 'black-forest-labs/flux-3-image-klein' },
  };
  say(
    `# Live check, ${new Date().toISOString().slice(0, 16)}, ${has('spend') ? 'with' : 'without'} paid requests`,
  );
  for (const s of services) {
    say(`\n## ${s}`);
    const ai = createInference();
    if (
      !(await step('the key works', async () => {
        await ai.connect(s, KEYS[s] ?? '', s === 'litellm' ? env.LITELLM_URL : undefined);
      }))
    ) {
      continue;
    }
    for (const { id } of ai.purposesOf(s)) {
      await step(id, async () => {
        const l = await ai.offers(s, id);
        const m = ai.using(id);
        if ((!l.length || !m) && s === 'litellm') {
          return 'not on this gateway';
        }
        if (!l.length || !m) {
          throw new Error('nothing offered');
        }
        await ai.choose(s, id, m.id);
        return `${l.length} models, starts with ${m.id}${id === 'chat' || id === 'transcription' ? '' : `; form: ${Object.keys(ai.form(id)).join(', ')}`}`;
      });
    }
    if (s === 'huggingface') {
      // The same model by each company. The form has to change, and come by way of Hugging Face, or a page can't have it.
      for (const [id, model, by, path] of [
        ['videoFromImage', 'MiniMaxAI/MiniMax-H3', 'wavespeed', '/wavespeed/api/v3/models'],
        ['imageEdit', 'black-forest-labs/FLUX.2-klein-9B', 'replicate', '/replicate/v1/models/'],
      ]) {
        await step(`${model} run by ${by}, asked through Hugging Face`, async () => {
          seen.length = 0;
          await ai.choose(s, id, `${model}:${by}`);
          const r = seen.find((x) => x.at.startsWith(`router.huggingface.co${path}`));
          if (!r) {
            throw new Error('the router was not asked');
          }
          if (r.status !== 200) {
            throw new Error(`the router answered ${r.status}, so web pages get the basic form`);
          }
          return Object.keys(ai.form(id)).join(', ');
        });
      }
      await step('a Space describes itself', async () => {
        await ai.choose(s, 'image', 'spaces/MiniMaxAI/minimax-h3-image');
        return Object.keys(ai.form('image')).join(', ');
      });
      await step('search', async () => `${(await ai.search('image', 'qwen')).length} found for “qwen”`);
    }
    if (!has('spend')) {
      continue;
    }
    const cheap = CHEAP[s] ?? {};
    const can = (id) => ai.using(id);
    const use = async (id) => {
      if (cheap[id]) {
        await ai.choose(s, id, cheap[id]);
      }
      return ai.using(id).id;
    };
    const make = (id, input, name) =>
      step(`makes: ${id}`, async () => {
        const model = await use(id);
        const r = await ai.run(id, input, { signal: AbortSignal.timeout(900000) });
        const o = r.outputs?.[0];
        if (!o) {
          throw new Error('no file came back');
        }
        const b =
          o.blob ??
          (o.base64
            ? new Blob([Buffer.from(o.base64, 'base64')], { type: o.mimeType })
            : await (await real(o.uri)).blob());
        const file = `live-out/${s}-${name}.${((o.mimeType ?? b.type).split('/')[1] ?? 'bin').replace(/;.*/, '').replace('mpeg', 'mp3').replace('x-wav', 'wav')}`;
        writeFileSync(file, Buffer.from(await b.arrayBuffer()));
        made[id] = b;
        return `${model}, ${Math.round(b.size / 1024)} KB, ${file}`;
      });
    const made = {};
    if (can('chat')) {
      await step('answers, and uses a tool', async () => {
        const model = await use('chat');
        const r = await ai.run('chat', {
          system: 'You edit video. Use the tool.',
          tools: [
            {
              name: 'cut',
              description: 'Cut the clip at a second',
              parameters: { type: 'object', properties: { at: { type: 'number' } }, required: ['at'] },
            },
          ],
          messages: [{ role: 'user', content: [{ type: 'text', text: 'Cut at 2 seconds.' }] }],
        });
        if (r.toolCalls?.[0]?.input?.at !== 2) {
          throw new Error(`${model} did not cut: ${r.text}`);
        }
        return model;
      });
    }
    if (can('image')) {
      await make(
        'image',
        { prompt: 'A red kite over a green hill', ...(ai.form('image').quality ? { quality: 'low' } : {}) },
        'image',
      );
    }
    if (can('speech')) {
      await make('speech', { text: 'The quick brown fox jumps over the lazy dog.' }, 'speech');
    }
    if (can('transcription') && made.speech) {
      await step('writes that down again', async () => {
        const r = await ai.run('transcription', {
          audio: { uri: '', blob: made.speech, start: 0, end: 5, duration: 5 },
        });
        if (!/fox/i.test(r.text)) {
          throw new Error(`it heard: ${r.text}`);
        }
        return r.text;
      });
    }
    if (has('video') && can('video')) {
      await make('video', { prompt: 'A red kite over a green hill, slow pan' }, 'video');
    }
    if (has('music') && can('music')) {
      await make('music', { prompt: 'Calm piano' }, 'music');
    }
  }
  say(`\n${failed ? `${failed} failed` : 'Everything worked'}`);
  writeFileSync('live-out/report.md', `${lines.join('\n')}\n`);
  console.log('\nSaved as live-out/report.md. It holds no keys.');
} finally {
  await server.close();
}
process.exit(failed ? 1 : 0);
