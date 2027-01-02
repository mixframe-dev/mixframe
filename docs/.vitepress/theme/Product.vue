<script setup lang="ts">
import { ref } from 'vue';
import { withBase } from 'vitepress';
import Launch from './Launch.vue';
import Window from './Window.vue';
import Ending from './Ending.vue';
import AssistantDemo from './AssistantDemo.vue';
const { editor } = defineProps<{ editor: 'image' | 'video' }>();
const video = editor === 'video';
const layers = ['Edition and trim', 'Tangerine runner', 'Ground shadow', 'Pace lettering', 'Lilac paper'];
const visible = ref(layers.map(() => true));
const amount = ref(50);
const cutout = ref(false);
const craft = [
  [
    'Three-point editing',
    'Mark your source and sequence ranges. Insert a new shot or overwrite the picture while the dialogue keeps playing.',
  ],
  [
    'Precision trimming',
    'Roll a cut by a frame. Ripple out a pause. Slip to a better reaction or slide the whole shot between its neighbors.',
  ],
  [
    'Complex sequences',
    'Link picture and sound, organize selects in bins and mark beats. Nest a finished scene to move it as one piece.',
  ],
  [
    'Speed changes',
    'Ramp into slow motion, freeze a frame or reverse a shot. Preserve vocal pitch when you change speed.',
  ],
  [
    'Lighter playback',
    'Cut with lower-resolution copies of heavy footage. Keep the original files for the final render.',
  ],
  [
    'Keyboard presets',
    'Choose Premiere Pro, Final Cut Pro, Final Cut Pro 7 or Avid shortcuts. Remap individual keys to match your setup.',
  ],
];
const features = video
  ? [
      [
        'Motion graphics & compositing',
        'Animate the details.',
        'Shape the acceleration of a title with keyframe curves and motion blur. Animate type letter by letter or import Lottie graphics. Track a mask, pin footage to a screen and build custom effects with GLSL.',
        'title',
        'Title controls and timeline',
      ],
      [
        'Sound',
        'Mix against picture.',
        'Record a voiceover while the sequence plays. Each take lands on its own voiceover track with automatic ducking. Balance the tracks, process the dialogue and export the audio separately.',
        '',
        '',
      ],
      [
        'Subtitles',
        'Captions that follow the cut.',
        'Transcribe locally, style the active word and keep captions linked to the dialogue as you recut. Import and export SRT and WebVTT for the next handoff.',
        'captions',
        'Styled captions in the editor',
      ],
    ]
  : [
      [
        'Layers & compositing',
        'Take the image apart.',
        'Keep the subject, shadows, type and background on separate layers. Group a composite, change its blend mode or paint a mask to reveal the shot beneath. Adjust the crop later without losing the edges.',
        'retouch',
        'Image editing and brush controls',
      ],
      [
        'Graphic design',
        'A design studio inside the image editor.',
        'Build a campaign from one set of artwork. Set type and shapes over the product shot, save the colors and fonts in a brand kit, then lay out the poster, social crop and pitch deck across pages and sizes.',
        '',
        '',
      ],
      [
        'Reusable layouts',
        'Templates that scale.',
        'Start with a template and replace its copy and photography. Keep the layout intact across a series of covers, then add pages for the next edition.',
        '',
        '',
      ],
    ];
</script>
<template>
  <div class="landing product" :class="editor">
    <header class="hero">
      <div class="wrap showcase-hero">
        <div class="intro">
          <div class="kicker">Mixframe {{ video ? 'Video' : 'Image' }} Editor</div>
          <h1>
            {{
              video
                ? 'Professional nonlinear editing, right in your browser.'
                : 'Professional image editing, without Photoshop.'
            }}
          </h1>
          <p>
            {{
              video
                ? 'Source and program monitors, multitrack timelines, three-point editing, advanced trimming, color grading, motion graphics and audio mixing. Free from ingest to export.'
                : 'Open layered PSD files, retouch photographs, composite images and create graphic designs directly in your browser. Free to use, with local processing and no subscription.'
            }}
          </p>
          <Launch :editor />
          <small
            >{{ video ? 'No subscription · Local rendering' : 'PSD & PSB support · Local editing' }} · No
            watermarks</small
          >
        </div>
        <img
          class="window"
          fetchpriority="high"
          :src="withBase('/shots/' + editor + '-pro.webp')"
          width="1800"
          height="1125"
          :alt="
            video
              ? 'Sprite Fright open on the Mixframe timeline'
              : 'Pace poster open in Mixframe with five layers'
          "
        />
      </div>
    </header>
    <section v-if="video" class="wrap spread">
      <div class="headline">
        <h2>An editing environment you already know.</h2>
        <p>
          Load a take in the source monitor. Set In and Out, make the cut and judge the timing in the program
          monitor.
        </p>
      </div>
      <Window shot="cut" alt="Mixframe video editing workspace" />
      <div class="points">
        <div v-for="[title, text] in craft" :key="title">
          <h3>{{ title }}</h3>
          <p>{{ text }}</p>
        </div>
      </div>
    </section>
    <section v-else class="wrap spread">
      <div class="headline">
        <h2>Open your Photoshop files.</h2>
        <p>
          Import a PSD or PSB with its supported layers, masks, groups, type and adjustments. Make your
          changes and send back a layered PSD.
        </p>
      </div>
      <div class="exhibit">
        <div class="layer-picker">
          <h3>Inside Pace.psd</h3>
          <p>Toggle the five pixel layers, then try the same file in Mixframe.</p>
          <button
            v-for="(name, i) in layers"
            :key="name"
            :aria-pressed="visible[i]"
            @click="visible[i] = !visible[i]"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              aria-hidden="true"
            >
              <path d="M2 12Q12 -2 22 12Q12 26 2 12Z" />
              <circle cx="12" cy="12" r="3" />
              <path v-if="!visible[i]" d="M3 3L21 21" /></svg
            >{{ name }}
          </button>
          <a class="textlink" download="Pace.psd" :href="withBase('/studio/Pace.psd')">Download Pace.psd ↓</a>
        </div>
        <div class="paper" role="img" aria-label="Pace poster with individually switchable layers">
          <img
            v-for="(file, i) in ['pace-paper', 'pace-type', 'pace-shadow', 'pace', 'pace-edition']"
            v-show="visible[4 - i]"
            :key="file"
            :class="file"
            :src="withBase('/shots/' + file + '.webp')"
            loading="lazy"
            alt=""
          />
        </div>
      </div>
      <p class="fine caveat">
        Missing fonts can turn type into pixels. Convert Lab and multichannel files before opening.
        <a class="textlink" :href="withBase('/image')">PSD import notes →</a>
      </p>
    </section>
    <section class="proof">
      <div class="wrap spread">
        <div class="kicker">{{ video ? 'Color grading' : 'Photography & retouching' }}</div>
        <div class="headline">
          <h2>
            {{
              video
                ? 'From primary correction to selective grading.'
                : 'Control the correction down to the brushstroke.'
            }}
          </h2>
          <p>
            {{
              video
                ? 'Balance a shot with wheels, curves and scopes. Isolate colors with HSL, load a LUT or carry a look across the scene with an adjustment layer. Keyframe the grade as the light changes.'
                : 'Select the area you want to change. Paint a mask, retouch a detail and use an adjustment layer to bring up the subject without lifting the background.'
            }}
          </p>
        </div>
        <div class="compare">
          <img
            :src="withBase(video ? '/shots/ask-before.webp' : '/shots/photo-before.webp')"
            alt="Original"
            loading="lazy"
          />
          <img
            :src="withBase(video ? '/shots/ask-warm.webp' : '/shots/photo-after.webp')"
            :style="{ clipPath: 'inset(0 0 0 ' + amount + '%)' }"
            alt="Adjusted"
            loading="lazy"
          />
          <span :style="{ left: amount + '%' }"></span>
          <input aria-label="Compare original and adjusted image" type="range" v-model.number="amount" />
        </div>
        <p class="fine caveat">
          Drag to compare the original and
          {{ video ? 'the warmer grade.' : 'a vignette applied in Mixframe.' }}
        </p>
      </div>
    </section>
    <div class="wrap">
      <section
        v-for="([label, title, copy, shot, alt], i) in features"
        :key="label"
        :id="!video && i === 1 ? 'design' : undefined"
        class="story"
        :class="{ reverse: i === 2 }"
      >
        <div>
          <div class="kicker">{{ label }}</div>
          <h2>{{ title }}</h2>
          <p>{{ copy }}</p>
        </div>
        <Window v-if="shot" :shot :alt />
        <div v-else-if="video" class="wave" aria-hidden="true">
          <div v-for="j in 3" :key="j">
            <i
              v-for="k in 86"
              :key="k"
              :style="{ height: 8 + Math.abs(Math.cos(k * j) * Math.sin(k / 9 + j)) * 88 + '%' }"
            ></i>
          </div>
        </div>
        <div v-else class="posters" :class="{ series: i === 2 }" aria-hidden="true">
          <div v-for="n in 3" :key="n">
            <b>PACE</b><img loading="lazy" :src="withBase('/shots/pace.webp')" alt="" /><small
              >TRACK / FIELD &nbsp; 00{{ n }}</small
            >
          </div>
        </div>
      </section>
    </div>
    <AssistantDemo v-if="video" video />
    <section v-else class="proof">
      <div class="wrap story">
        <div>
          <h2>Remove backgrounds on your own computer.</h2>
          <p>
            Download the model once and isolate a subject locally on supported devices. Preview a cutout
            against transparency.
          </p>
          <button class="act" :aria-pressed="cutout" @click="cutout = !cutout">
            {{ cutout ? 'Restore background' : 'Show cutout' }}
          </button>
        </div>
        <div class="paper">
          <div v-if="!cutout" class="orange"></div>
          <img class="pace" :src="withBase('/shots/pace.webp')" loading="lazy" alt="Orange running shoe" />
        </div>
      </div>
    </section>
    <section class="wrap story reverse">
      <div>
        <div class="kicker">{{ video ? 'Generative video' : 'Generative image editing' }}</div>
        <h2>{{ video ? 'Generate the missing shot.' : 'Choose the model for the job.' }}</h2>
        <p>
          {{
            video
              ? 'Try a moving insert from a reference frame. Bring the result onto the timeline, trim it to the gap and match it to the surrounding shots.'
              : 'Generate a different background or mask the part you want to replace. Keep the result on a separate layer so you can compare versions.'
          }}
        </p>
        <a class="textlink" :href="withBase('/models')">Connect your own provider →</a>
      </div>
      <Window v-if="video" shot="generate" alt="Generation panel in the video editor" />
      <img v-else class="window" :src="withBase('/studio/ice.webp')" alt="Glacial landscape" loading="lazy" />
    </section>
    <section v-if="video" class="wrap story">
      <div>
        <h2>One approved edit. Every deliverable.</h2>
        <p>
          Lock the parts of a template that need to stay fixed. Expose the fields that change, then use a CSV
          to produce versions with different names, prices or end cards.
        </p>
      </div>
      <Window shot="templates" alt="Video templates" />
    </section>
    <div class="band">
      <section class="wrap spread headline">
        <h2>{{ video ? 'Move between editing systems.' : 'Your photographs stay on your machine.' }}</h2>
        <div>
          <p>
            {{
              video
                ? 'Exchange sequences via OTIO, Final Cut Pro 7 XML and EDL. Move subtitles via SRT and WebVTT. Relink your media and check the import notes for effects and grades that need rebuilding.'
                : 'Local edits and exports run on your hardware. If you choose a hosted model, the inputs for that request go to your provider. Its usage fees may apply.'
            }}
          </p>
          <a class="textlink" :href="withBase(video ? '/interchange' : '/models')"
            >{{ video ? 'Check format support' : 'Explore model connections' }} →</a
          >
        </div>
      </section>
    </div>
    <section class="closing">
      <img
        class="closing-image"
        :src="withBase(video ? '/studio/ridge.webp' : '/studio/portrait.webp')"
        loading="lazy"
        alt=""
      />
      <h2>{{ video ? 'Try it on a real timeline.' : 'Start with an existing image.' }}</h2>
      <p v-if="video">
        Choose <i>Sprite Fright, short cut</i> in the video editor. Seven shots, thirty seconds and separate
        picture, sound and title tracks at 24 fps.
      </p>
      <p v-else>Open a photograph, a layered Photoshop document or the Pace poster from this page.</p>
      <Launch :editor />
    </section>
    <Ending />
  </div>
</template>
