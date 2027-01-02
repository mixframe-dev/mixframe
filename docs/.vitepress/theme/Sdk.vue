<script setup lang="ts">
/** The page for people who build with it. */
import { withBase } from 'vitepress';
import { ref } from 'vue';
import Ending from './Ending.vue';
import Window from './Window.vue';

const LOOKS = [
  { id: 'cut', name: 'Default', alt: 'The editor in its own dark look' },
  { id: 'sdk-light', name: 'Light', alt: 'The same editor in a light look' },
  { id: 'sdk-brand', name: 'Your brand', alt: 'The same editor in warm browns with an orange accent' },
  { id: 'sdk-simple', name: 'Simplified', alt: 'The same editor in Simple mode, with fewer tools' },
];
const look = ref('cut');
const status = ref('Copy');
let reset: ReturnType<typeof setTimeout>;
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText('npm install @mixframe/sdk');
    status.value = 'Copied';
  } catch {
    status.value = 'Select to copy';
  }
  clearTimeout(reset);
  reset = setTimeout(() => (status.value = 'Copy'), 2500);
}
const setups: Record<string, string> = {
  cut: "{ theme: { mode: 'dark' } }",
  'sdk-light': "{ theme: 'light' }",
  'sdk-brand': "{ theme: { mode: 'dark', accent: '#ff7a45', background: '#1b1512', radius: 6 } }",
  'sdk-simple': "{ ui: { preset: 'minimal' } }",
};
const PARTS: [string, string, string][] = [
  [
    'Add a command',
    'Register a command with typed inputs. Give the same operation to a button, a script and the assistant.',
    '/plugins',
  ],
  [
    'Connect an agent',
    'Let an MCP client inspect a scene and call editing tools. Add a host tool that searches your own footage library.',
    '/assistant',
  ],
  [
    'Replace a panel',
    'Use slots to replace the media library or a single track header. Keep the timeline and its selection behavior.',
    '/theming',
  ],
  [
    'Connect a model',
    'Supply a function or endpoint. Mixframe builds the input form and tracks the job. The inference module also runs without an editor.',
    '/inference',
  ],
  [
    'Store projects',
    'Route media uploads to your bucket and project saves to your database. Or use browser storage for a local workflow.',
    '/projects',
  ],
  [
    'Render in Node',
    'Install the native dependencies to render without a browser, or run the Chrome backend to use its media pipeline.',
    '/rendering',
  ],
];
const USES = [
  [
    '01   Design the master',
    'Give a producer the full video editor. In Pro, mark the market name, offer and end-card artwork as editable template fields.',
  ],
  [
    '02   Limit the revision',
    'Open the template with the Adopter role. Local teams can change the fields you exposed while the approved timing stays locked.',
  ],
  [
    '03   Render each market',
    'Pass a CSV to the CLI. Mixframe checks the rows before the first render, then writes one file per row.',
  ],
];
</script>

<template>
  <div class="landing developer">
    <header class="hero">
      <div class="wrap">
        <div class="intro">
          <div class="eyebrow">Mixframe SDK</div>
          <h1>Mixframe<br />in your app.</h1>
          <p>
            Embed the video timeline or layered image editor. Run edits from TypeScript or an MCP agent, then
            render the saved project in a browser or Node.
          </p>
          <div class="acts">
            <a class="act main" :href="withBase('/start')"
              >Read the docs <span aria-hidden="true" class="go"></span
            ></a>
            <a class="act" :href="withBase('/app/')" target="_self">Try the demo</a>
          </div>
          <div class="command">
            <code>npm install @mixframe/sdk</code>
            <button type="button" aria-label="Copy the install command" @click="copy">
              <svg
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <rect x="5" y="5" width="9" height="9" rx="2" />
                <path d="M10 3V2H2v8h1" />
              </svg>
              <span aria-live="polite">{{ status }}</span>
            </button>
          </div>
        </div>
        <div class="stack" aria-hidden="true">
          <img :src="withBase('/studio/stack.webp')" alt="" fetchpriority="high" />
        </div>
      </div>
    </header>
    <section class="wrap spread stage" aria-label="Editor themes">
      <div class="headline">
        <h2>One cut, four configurations.</h2>
        <div class="looks" role="group" aria-label="Choose a look">
          <button
            v-for="l in LOOKS"
            :key="l.id"
            type="button"
            :aria-pressed="look === l.id"
            :data-look="l.id"
            @click="look = l.id"
          >
            {{ l.name }}
          </button>
        </div>
      </div>
      <div class="swatch" :data-look="look">
        <Window v-for="l in LOOKS" v-show="look === l.id" :key="l.id" :shot="l.id" :alt="l.alt" />
      </div>
      <pre
        class="setup-code"
        aria-live="polite"
      ><code>await Mixframe.create('#editor', {{ setups[look] }})</code></pre>
    </section>
    <section class="proof">
      <div class="wrap spread code">
        <div>
          <h2>Mount one editor or both.</h2>
          <p>
            Choose a JavaScript entry point, a web component or the Vue wrapper. The suite loads each editor
            when the user opens it. Local playback and export work without a render server.
          </p>
          <a class="textlink" :href="withBase('/start')"
            >Follow the quickstart <span aria-hidden="true" class="go"></span
          ></a>
        </div>
        <div class="vp-doc sample"><slot name="code" /></div>
      </div>
    </section>
    <section class="wrap spread">
      <div class="headline">
        <h2>Beyond the embed</h2>
        <p>A host can replace the interface a piece at a time and keep using the same project format.</p>
      </div>
      <div class="links">
        <a v-for="[name, text, to] in PARTS" :key="name" :href="withBase(to)">
          <b>{{ name }}</b>
          <span>{{ text }}</span>
        </a>
      </div>
    </section>
    <section class="wrap uses">
      <h2>One approved spot. A file for every market.</h2>
      <dl>
        <div v-for="[name, text] in USES" :key="name">
          <dt>{{ name }}</dt>
          <dd>{{ text }}</dd>
        </div>
        <div>
          <pre
            class="setup-code"
          ><code>npx @mixframe/sdk render template.json --values markets.csv -o out/spot.mp4</code></pre>
          <a class="textlink" :href="withBase('/templates')"
            >Template fields and roles <span class="go" aria-hidden="true"></span
          ></a>
        </div>
      </dl>
    </section>
    <section class="closing">
      <h2>Inspect the SDK source.</h2>
      <p>
        Mixframe uses FSL-1.1-MIT, which restricts competing uses. Each version becomes available under MIT
        two years after release.
      </p>
      <div class="acts">
        <a class="act main" :href="withBase('/start')">Integration guide</a>
        <a class="act" href="https://github.com/mixframe-dev/mixframe/blob/main/LICENSE">Read the license</a
        ><a class="act" href="https://github.com/mixframe-dev/mixframe">GitHub</a>
      </div>
    </section>

    <Ending />
  </div>
</template>
