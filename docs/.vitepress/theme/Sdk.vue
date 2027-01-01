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
const copied = ref(false);
async function copy(): Promise<void> {
  await navigator.clipboard.writeText('npm install @mixframe/sdk');
  copied.value = true;
  setTimeout(() => (copied.value = false), 1600);
}
const PARTS: [string, string, string][] = [
  [
    'Match your brand',
    'Set colors, fonts and corners with one theme object. Replace any part of the interface with your own.',
    '/theming',
  ],
  [
    'Show only what you need',
    'Three modes and a switch for every feature, from a caption tool to a full editing suite.',
    '/interface',
  ],
  [
    'Use any AI model',
    'Connect models as functions or endpoints. Mixframe draws the forms and tracks the jobs.',
    '/models',
  ],
  [
    'Keep your own storage',
    'Save to your bucket and database, with autosave, versions and crash recovery included.',
    '/backend',
  ],
  [
    'Automate everything',
    'Every action is a command. Script it, or hand it to an agent over MCP.',
    '/plugins',
  ],
  ['Render anywhere', 'Export in the browser with no servers, or run the same engine in Node.', '/rendering'],
];
const USES = [
  ['Marketing platforms', 'Let teams adapt campaign videos without breaking the brand.'],
  ['Social and creator tools', 'Give users captions, trims and resizing right where they publish.'],
  ['AI products', 'Put a real editor behind your model’s output.'],
  ['Learning and media', 'Trim, title and caption without sending anyone to another app.'],
];
</script>

<template>
  <div class="landing">
    <header class="hero">
      <h1>Add a video and image editor to your product</h1>
      <p>
        The Mixframe SDK gives your users a complete creative suite inside your app. Add it with one import,
        make it look like yours, and connect your own storage and AI.
      </p>
      <div class="acts">
        <a class="act main" :href="withBase('/start')">Read the docs</a>
        <a class="act" :href="withBase('/app/')" target="_self">Try the demo</a>
      </div>
      <button
        type="button"
        class="command"
        :aria-label="copied ? 'Copied' : 'Copy the install command'"
        @click="copy"
      >
        <code>npm install @mixframe/sdk</code><span>{{ copied ? 'Copied' : 'Copy' }}</span>
      </button>
    </header>

    <section class="stage" aria-label="Looks of the editor">
      <div class="tabs" role="group" aria-label="Choose a look">
        <button
          v-for="l in LOOKS"
          :key="l.id"
          type="button"
          :aria-pressed="look === l.id"
          @click="look = l.id"
        >
          {{ l.name }}
        </button>
      </div>
      <Window
        v-for="l in LOOKS"
        v-show="look === l.id"
        :key="l.id"
        :shot="l.id"
        :alt="l.alt"
        :eager="l.id === 'cut'"
      />
    </section>

    <section class="feature split code">
      <div>
        <h2>Running in minutes</h2>
        <p>
          Use plain JavaScript, a web component or Vue. Editing, playback and export all happen in the
          browser, so there’s no backend to set up.
        </p>
        <ul>
          <li>Works in any framework</li>
          <li>Typed API for everything in the interface</li>
          <li>One editor, or both behind a front page</li>
        </ul>
      </div>
      <div class="vp-doc sample"><slot name="code" /></div>
    </section>

    <section class="feature center">
      <h2>Built to be made your own</h2>
      <p>Start with the defaults and change as much as you like.</p>
      <div class="tools links">
        <a v-for="[name, text, to] in PARTS" :key="name" :href="withBase(to)">
          <b>{{ name }}</b>
          <span>{{ text }}</span>
        </a>
      </div>
    </section>

    <section class="feature split uses">
      <div>
        <h2>What teams build with it</h2>
        <p>Anywhere people make or change media, they can do it without leaving your product.</p>
      </div>
      <dl>
        <div v-for="[name, text] in USES" :key="name">
          <dt>{{ name }}</dt>
          <dd>{{ text }}</dd>
        </div>
      </dl>
    </section>

    <section class="closing">
      <h2>See it in your own app</h2>
      <p>The source is open to read and change. Every release becomes MIT after two years.</p>
      <div class="acts">
        <a class="act main" :href="withBase('/start')">Read the docs</a>
        <a class="act" href="https://github.com/mixframe-dev/mixframe">View on GitHub</a>
      </div>
    </section>

    <Ending />
  </div>
</template>
