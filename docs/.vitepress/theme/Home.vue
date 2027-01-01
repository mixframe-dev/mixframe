<script setup lang="ts">
/** The product page. Every picture is taken from the editors by scripts/shots.mjs. */
import { withBase } from 'vitepress';
import { computed, ref } from 'vue';
import Downloads from './Downloads.vue';
import { downloads, SYSTEMS, systems } from './downloads';
import Ending from './Ending.vue';
import Window from './Window.vue';

const VIEWS = [
  { id: 'cut', name: 'Video', alt: 'The Mixframe video editor with a short film on the timeline' },
  { id: 'retouch', name: 'Images', alt: 'The Mixframe image editor with tools, layers and effects' },
  {
    id: 'assistant',
    name: 'AI assistant',
    alt: 'The assistant beside the timeline, after making a shot warmer',
  },
];
const view = ref('cut');
const names = computed(() =>
  systems
    .map((s) => SYSTEMS[s])
    .join(', ')
    .replace(/, ([^,]*)$/, ' and $1'),
);

interface Request {
  id: string;
  say: string;
  done: string;
  alt: string;
}
const START = { id: 'before', alt: 'A girl balances over a fallen tree in a sunlit forest' };
const REQUESTS: Request[] = [
  {
    id: 'warm',
    say: 'Make it warmer',
    done: 'Raised the temperature and lifted the exposure.',
    alt: 'The same shot in warm evening light',
  },
  {
    id: 'night',
    say: 'Turn day into night',
    done: 'Cooled the color, dropped the exposure, added a vignette.',
    alt: 'The same shot, dark and blue, as if by moonlight',
  },
  {
    id: 'film',
    say: 'Give it an old film look',
    done: 'Took out the color, added contrast and grain.',
    alt: 'The same shot in black and white with grain',
  },
  {
    id: 'captions',
    say: 'Add captions',
    done: 'Added a caption track in the Punch style.',
    alt: 'The same shot with bold captions, the spoken word in yellow',
  },
];
const now = ref<{ id: string; alt: string }>(START);
const was = ref<{ id: string; alt: string }>(START);
const wipes = ref(0);
const urlOf = (id: string): string => withBase(`/shots/ask-${id}.webp`);
const asked = computed(() => REQUESTS.find((r) => r.id === now.value.id));
async function ask(r: Request): Promise<void> {
  const next = now.value.id === r.id ? START : r;
  const image = new Image();
  image.src = urlOf(next.id);
  await image.decode().catch(() => {});
  was.value = now.value;
  now.value = next;
  wipes.value++;
}

const TOOLS = [
  ['Precise trimming', 'Ripple, roll, slip and slide edits, speed ramps and nested sequences.'],
  ['Color grading', 'Wheels, curves, LUTs, secondaries and scopes.'],
  ['Motion', 'Keyframes with editable curves, motion blur and corner pinning.'],
  ['Audio mixing', 'A full mixer, voiceover, and music that ducks under dialogue.'],
  ['Masks and tracking', 'Draw a mask, feather it, and let it follow the subject.'],
  ['Effects', 'Dozens of effects and transitions, plus your own in GLSL.'],
];
const FILES = ['Premiere Pro', 'DaVinci Resolve', 'Photoshop', 'OTIO', 'XML', 'EDL', 'SRT', 'VTT', 'LUTs'];
const QUESTIONS = [
  ['Do I need an account?', 'No. Open Mixframe in your browser and start editing.'],
  [
    'Where do my files go?',
    'They stay on your computer. Projects are saved in your browser or in a folder you choose. Media is only sent somewhere when you connect a service, such as an AI model, and use it.',
  ],
  [
    'Which AI models can I use?',
    'Models from OpenAI, Anthropic, Google, Hugging Face and OpenRouter, with your own key. You pay the provider directly. Automatic captions and background removal can run on your computer without one.',
  ],
  [
    'Can I bring projects from other editors?',
    'Yes. Timelines from Premiere Pro and DaVinci Resolve open as OTIO, Final Cut XML or EDL, and Photoshop files open with their layers.',
  ],
  [
    'Which browsers work?',
    'Current versions of Chrome and Edge work best. Safari and Firefox have what it needs, but have had less testing.',
  ],
];
</script>

<template>
  <div class="landing">
    <header class="hero">
      <h1>Video and image editing, with AI built in</h1>
      <p>
        Mixframe is a complete creative suite in your browser. Cut, grade, caption and design by hand, or
        describe the edit and let AI do it for you.
      </p>
      <div class="acts">
        <a class="act main" :href="withBase('/app/')" target="_self">Start creating</a>
        <a v-if="downloads.length" class="act" href="#download">Download for {{ names }}</a>
        <a v-else class="act" href="#features">See what it does</a>
      </div>
      <p class="fine">No account. No install.</p>
    </header>

    <section class="stage" aria-label="Mixframe">
      <div class="tabs" role="group" aria-label="Choose a view">
        <button
          v-for="v in VIEWS"
          :key="v.id"
          type="button"
          :aria-pressed="view === v.id"
          @click="view = v.id"
        >
          {{ v.name }}
        </button>
      </div>
      <Window
        v-for="v in VIEWS"
        v-show="view === v.id"
        :key="v.id"
        :shot="v.id"
        :alt="v.alt"
        :eager="v.id === 'cut'"
      />
    </section>

    <section id="features" class="feature center">
      <h2>Describe the edit. Watch it happen.</h2>
      <p>
        The assistant works on your real timeline. Every change it makes is an ordinary edit you can adjust,
        and one undo takes it all back.
      </p>
      <div class="ask">
        <div class="screen">
          <img :src="urlOf(was.id)" alt="" width="1920" height="804" loading="lazy" />
          <div :key="wipes" class="wipe" :class="{ still: !wipes }">
            <img :src="urlOf(now.id)" :alt="now.alt" width="1920" height="804" loading="lazy" />
          </div>
        </div>
        <div class="requests" role="group" aria-label="Try a request">
          <button
            v-for="r in REQUESTS"
            :key="r.id"
            type="button"
            :aria-pressed="now.id === r.id"
            @click="ask(r)"
          >
            {{ r.say }}
          </button>
        </div>
        <p class="fine" aria-live="polite">
          {{ asked ? asked.done : 'Pick one to try it. These are real results, rendered in Mixframe.' }}
        </p>
      </div>
    </section>

    <section class="feature split">
      <div>
        <h2>Generate what you didn’t shoot</h2>
        <p>
          Create video, images, voiceover, music and sound effects without leaving your project. Results land
          right on the timeline.
        </p>
        <ul>
          <li>Text to video, image to video, extend and reframe</li>
          <li>Voiceover, voice cloning, dubbing and lip sync</li>
          <li>Bring your own models from the providers you trust</li>
        </ul>
      </div>
      <Window shot="generate" alt="Generating a video clip from a description, beside the timeline" />
    </section>

    <section class="feature split turned">
      <div>
        <h2>Captions in one click</h2>
        <p>Turn speech into captions that stay in sync through every cut, then pick a style that fits.</p>
        <ul>
          <li>Ten animated styles with word-by-word highlighting</li>
          <li>Transcribes on your own computer, so audio stays private</li>
          <li>Import and export SRT and VTT</li>
        </ul>
      </div>
      <Window shot="captions" alt="Animated captions, with the caption styles open beside the picture" />
    </section>

    <section class="feature center">
      <h2>Professional tools, when you want them</h2>
      <p>
        Start in Simple mode. Switch to Standard or Pro in the same project whenever you need more control.
      </p>
      <Window shot="grade" alt="Pro mode, with color controls, trim tools and a program monitor" />
      <dl class="tools">
        <div v-for="[name, text] in TOOLS" :key="name">
          <dt>{{ name }}</dt>
          <dd>{{ text }}</dd>
        </div>
      </dl>
    </section>

    <section class="feature split">
      <div>
        <h2>Design in the same place</h2>
        <p>Make the thumbnail, the poster and the social posts without switching apps.</p>
        <ul>
          <li>Layers, masks, brushes and retouching</li>
          <li>One-click background removal</li>
          <li>Every size of a design at once, in your brand’s colors and fonts</li>
        </ul>
      </div>
      <Window shot="retouch" alt="The image editor with a group portrait, its title and its layers" />
    </section>

    <section class="feature split turned">
      <div>
        <h2>Make one. Publish hundreds.</h2>
        <p>Turn any project into a template, choose what can change, and lock the rest.</p>
        <ul>
          <li>Fill templates in with a simple form</li>
          <li>Make one video per row of a spreadsheet</li>
          <li>Start from openers, lower thirds, quotes and promos</li>
        </ul>
      </div>
      <Window shot="templates" alt="Templates for openers, names, quotes and products" />
    </section>

    <section class="files">
      <h2>Works with what you already use</h2>
      <ul>
        <li v-for="f in FILES" :key="f">{{ f }}</li>
      </ul>
    </section>

    <section v-if="downloads.length" id="download" class="feature center">
      <h2>Get Mixframe for your desktop</h2>
      <p>The same suite as a native app. Your projects and footage stay in folders on your disk.</p>
      <Downloads />
      <p v-if="systems.includes('macos')" class="fine">
        If macOS says it can’t check the app, allow it under System Settings, Privacy &amp; Security.
      </p>
    </section>

    <section class="questions">
      <h2>Questions and answers</h2>
      <div>
        <details v-for="[q, a] in QUESTIONS" :key="q">
          <summary>{{ q }}</summary>
          <p>{{ a }}</p>
        </details>
      </div>
    </section>

    <section class="closing">
      <h2>Start your next project</h2>
      <p>Open Mixframe and drop in your footage. It takes a few seconds.</p>
      <div class="acts">
        <a class="act main" :href="withBase('/app/')" target="_self">Start creating</a>
      </div>
    </section>

    <section class="builders">
      <div>
        <h2>Building your own product?</h2>
        <p>Add Mixframe’s editors to your app with the SDK.</p>
      </div>
      <a class="act" :href="withBase('/sdk/')">Explore the SDK</a>
    </section>

    <Ending />
  </div>
</template>
