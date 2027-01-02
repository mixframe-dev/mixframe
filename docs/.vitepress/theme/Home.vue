<script setup lang="ts">
import { withBase } from 'vitepress';
import { ref, computed } from 'vue';
import Reel from './Reel.vue';
import Launch from './Launch.vue';
import AssistantDemo from './AssistantDemo.vue';
import Downloads from './Downloads.vue';
import { downloads, systems } from './downloads';
import Ending from './Ending.vue';

const suite = [
  [
    'Video Editor',
    '/shots/video-pro.webp',
    'Cut on a multitrack timeline with source and program monitors. Trim a scene, grade the footage, animate titles and mix the soundtrack.',
    '/video-editor/',
    'video',
  ],
  [
    'Image Editor',
    '/shots/image-pro.webp',
    'Open layered Photoshop files, retouch portraits and composite photographs. Build everything from a poster to a multi-page pitch deck.',
    '/image-editor/',
    'image',
  ],
  [
    'Generative AI',
    '/shots/generate.webp',
    'Generate images, video, music, speech and sound effects inside the editor. Connect your own providers and bring the results into your project.',
    '/#ai',
    '',
  ],
];
const selected = ref(0);
const benefits = [
  [
    'Desktop-class editing in a browser',
    'Mixframe uses your hardware for accelerated graphics, media processing and rendering. Start editing as soon as the page opens.',
  ],
  [
    'Familiar from the first frame',
    'Keep your keyboard shortcuts from Premiere Pro, Final Cut Pro or Avid. Work with the same bins, tracks and layers you already know.',
  ],
  [
    'Your files, on your machine',
    'Start cutting straight from local media. Save projects to disk and come back to them without uploading the rushes.',
  ],
  [
    'Free professional tools',
    'The first export and the hundredth cost the same. No subscription, paid upgrade or watermark.',
  ],
  [
    'AI without vendor lock-in',
    'Connect your own accounts, change models between jobs or run supported tasks locally.',
  ],
  [
    'Extensible by design',
    'Write a shader, script a repetitive edit or add a tool with a plugin. The source code is public.',
  ],
];
const transfers = [
  {
    name: 'Premiere Pro',
    file: 'Final Cut Pro 7 XML',
    title: 'Bring the sequence, including the nests.',
    text: 'Export Final Cut Pro XML from Premiere. In Mixframe, import the timeline and relink the source media. Cuts, markers, nested sequences and position keyframes can travel this way.',
    limit:
      'Grades, effects and masks stay behind. Speed ramps arrive as a series of constant-speed clips. Keep a reference export for comparison.',
    guide: '/interchange',
    app: 'video',
  },
  {
    name: 'Photoshop',
    file: 'PSD / PSB',
    title: 'Open the layered file. Send back a PSD.',
    text: 'Drop a PSD or PSB into the image editor. Work with its layers, groups, masks, shapes, type and supported adjustments. Save a new PSD for the next round of notes.',
    limit:
      'Missing fonts turn editable type into pixels. Check your fonts first. Lab and multichannel files need conversion before import.',
    guide: '/image',
    app: 'image',
  },
  {
    name: 'DaVinci Resolve',
    file: 'OpenTimelineIO',
    title: 'Bring the cut across for a recut.',
    text: 'Export an OTIO timeline and bring the source media with it. Mixframe reads cuts, trims, gaps, dissolves, markers and nested sequences. Check the import notes before starting revisions.',
    limit:
      'OTIO interchange here leaves out titles, sound levels and grades. Keep the Resolve project for finishing.',
    guide: '/interchange',
    app: 'video',
  },
];
const transferIndex = ref(0);
const transfer = computed(() => transfers[transferIndex.value]);
const QUESTIONS = [
  [
    'What’s included for free?',
    'Both editors, graphic design, the full set of Pro controls and local export. No account or subscription required.',
  ],
  [
    'Can I work offline?',
    'The desktop app can edit local media offline. Online libraries, initial model downloads and hosted AI services need a connection.',
  ],
  [
    'Can I bring over a project?',
    'Open PSD or PSB files for images. For video, export a timeline as OTIO, Final Cut Pro 7 XML or EDL and bring the original media. Check the format notes above for limitations.',
  ],
  [
    'Is Mixframe open source?',
    'Mixframe is source-available under FSL-1.1-MIT. Each release converts to the MIT license after two years.',
  ],
  [
    'What happens when I switch to Pro?',
    'The workspace changes. You get the full editing controls on the same project, with no upgrade fee. Switch back to Simple or Standard from the View menu.',
  ],
  [
    'Do I need an account to export?',
    'No. Open the editor, work locally and export without signing in. The free app adds no watermark.',
  ],
  [
    'Does my footage leave my computer?',
    'Local editing and rendering happen on your device. A cloud model receives the inputs you send it. You can download models for local transcription and background removal on supported devices.',
  ],
  [
    'Do I have to buy AI credits?',
    'Mixframe does not sell you credits to edit. The assistant needs a connected language model. If you use a paid service for chat or generation, you pay that provider directly.',
  ],
  [
    'Can I use my own shortcuts and effects?',
    'Choose a keyboard preset or remap individual keys. In Pro, use Choose features to tailor the workspace. You can also write your own GLSL effects.',
  ],
  [
    'Which browser should I use?',
    'Start with a current version of Chrome or Edge. Safari and Firefox have had less testing.',
  ],
];
</script>

<template>
  <div class="landing studio suite">
    <header class="hero">
      <div class="wrap intro">
        <h1>Professional creative software, rebuilt for the web.</h1>
        <p>
          Video editing, image editing, graphic design and generative AI in a free, extensible creative suite
          that runs on your own hardware.
        </p>
        <Launch />
        <small>Free to use · No subscription · No account required</small>
      </div>
      <Reel />
    </header>
    <section class="wrap spread">
      <div class="headline"><h2>The creative suite</h2></div>
      <div class="exhibit">
        <div class="selector">
          <div v-for="([title, , copy, href, app], i) in suite" :key="title">
            <button :aria-pressed="selected === i" @click="selected = i">
              {{ title }} <span>{{ selected === i ? '−' : '+' }}</span>
            </button>
            <div v-if="selected === i">
              <p>{{ copy }}</p>
              <a class="textlink" :href="withBase(href)">Explore {{ app ? title : 'AI' }} →</a>
              <a v-if="app" class="textlink" :href="withBase('/app/?app=' + app)" target="_self">Launch ↗</a>
            </div>
          </div>
        </div>
        <img
          class="window"
          :key="selected"
          :src="withBase(suite[selected][1])"
          :alt="suite[selected][0] + ' workspace'"
          width="1440"
          height="900"
        />
      </div>
    </section>
    <section class="band">
      <div class="wrap spread">
        <h2>Why Mixframe?</h2>
        <div class="points">
          <div v-for="([title, copy], i) in benefits" :key="title">
            <span class="format">0{{ i + 1 }}</span>
            <h3>{{ title }}</h3>
            <p>{{ copy }}</p>
          </div>
        </div>
      </div>
    </section>
    <AssistantDemo />
    <section id="ai" class="wrap spread">
      <div class="headline">
        <h2>Generative AI, integrated into production.</h2>
        <p>
          Try a different background, fill a gap in the cut or audition a voiceover with the rest of the scene
          playing.
        </p>
      </div>
      <div class="points">
        <div>
          <h3>Images</h3>
          <p>Generate a backdrop for a portrait and layer it behind your subject.</p>
        </div>
        <div>
          <h3>Video</h3>
          <p>Turn a still into a moving shot and trim it into the sequence.</p>
        </div>
        <div>
          <h3>Audio</h3>
          <p>Create a scratch narration, music bed or sound effect and mix it against picture.</p>
        </div>
      </div>
      <div class="models">
        <h3>Choose your models</h3>
        <p>
          Connect OpenAI, Anthropic, Google, Hugging Face, OpenRouter or a compatible endpoint. Use separate
          providers for the assistant and generation. Providers may charge for usage.
        </p>
        <a class="textlink" :href="withBase('/models')">See supported connections →</a>
      </div>
    </section>
    <section class="wrap spread migration" id="compatibility">
      <div class="headline">
        <h2>Part of your existing workflow.</h2>
        <p>
          Bring over PSD, PSB, OTIO, XML, EDL, SRT, VTT, Lottie and LUT files. Choose an app to see what needs
          a second look.
        </p>
      </div>
      <div class="looks" role="group" aria-label="Where is your project now?">
        <button
          v-for="(origin, i) in transfers"
          :key="origin.name"
          type="button"
          :aria-pressed="transferIndex === i"
          @click="transferIndex = i"
        >
          {{ origin.name }}
        </button>
      </div>
      <div class="transfer" aria-live="polite">
        <div>
          <span class="format">{{ transfer.file }}</span>
          <h3>{{ transfer.title }}</h3>
          <a class="textlink" :href="withBase('/app/?app=' + transfer.app)" target="_self"
            >Open the {{ transfer.app }} editor <span aria-hidden="true" class="go"></span
          ></a>
        </div>
        <div>
          <p>{{ transfer.text }}</p>
          <p><strong>Check before delivery.</strong> {{ transfer.limit }}</p>
          <a class="textlink" :href="withBase(transfer.guide)"
            >Format details <span class="go" aria-hidden="true"></span
          ></a>
        </div>
      </div>
    </section>
    <section class="wrap spread help">
      <div class="files">
        <h2>Built for creative independence.</h2>
        <p>
          Creative software has become increasingly fragmented across subscriptions, proprietary ecosystems
          and cloud services. Even basic control over where files live, how work gets processed and which AI
          models you can use depends on the software you pay for.
        </p>
        <p>We built Mixframe around a different set of priorities.</p>
        <p>
          Professional creative tools should be freely accessible. Your projects should remain on hardware you
          control. You should be able to choose your own services, extend your software and continue working
          without maintaining a subscription.
        </p>
        <p>That’s why Mixframe exists.</p>
        <a class="textlink" href="https://github.com/mixframe-dev/mixframe">View on GitHub ↗</a>
      </div>
      <section class="questions">
        <h2>Using Mixframe</h2>
        <div>
          <details v-for="[q, a] in QUESTIONS" :key="q">
            <summary>{{ q }}</summary>
            <p>{{ a }}</p>
          </details>
        </div>
      </section>
    </section>
    <section v-if="downloads.length" class="wrap install">
      <h2>Keep the project on disk.</h2>
      <p>
        In the desktop app, your project, generated media and automatic backups live together in a folder.
        Original footage stays where you put it.
      </p>
      <Downloads />
      <p v-if="systems.includes('macos')" class="fine">
        If macOS says it can’t check the app, allow it under System Settings, Privacy &amp; Security.
      </p>
    </section>
    <section class="closing">
      <img class="closing-image" alt="" loading="lazy" :src="withBase('/studio/ridge.webp')" />
      <h2>Get Mixframe</h2>
      <Launch />
    </section>
    <section class="wrap builders">
      <div>
        <h2>Building creative software?</h2>
        <p>Embed the editors, extend their tools or render projects from the command line.</p>
      </div>
      <a class="act" :href="withBase('/sdk/')">Explore the SDK</a>
    </section>
    <Ending />
  </div>
</template>
