<script setup lang="ts">
import { computed, ref } from 'vue';
import { withBase } from 'vitepress';
defineProps<{ video?: boolean }>();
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
    say: 'Warm the shot',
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
let request = 0;
async function ask(r: Request): Promise<void> {
  const token = ++request;
  const next = now.value.id === r.id ? START : r;
  const image = new Image();
  image.src = urlOf(next.id);
  await image.decode().catch(() => {});
  if (token !== request) return;
  was.value = now.value;
  now.value = next;
  wipes.value++;
}
</script>
<template>
  <section class="proof">
    <div class="wrap spread">
      <div class="headline">
        <h2>{{ video ? 'Give your assistant the timeline.' : 'An AI assistant that can actually edit.' }}</h2>
        <p>
          Ask for a cooler grade or a caption track. The assistant works directly on your project. Inspect the
          settings, refine the result by hand or undo the edit in one step.
        </p>
      </div>
      <div class="ask">
        <div class="screen">
          <img :src="urlOf(was.id)" alt="" width="1920" height="804" loading="lazy" />
          <div :key="wipes" class="wipe" :class="{ still: !wipes }">
            <img :src="urlOf(now.id)" :alt="now.alt" width="1920" height="804" loading="lazy" />
          </div>
        </div>
        <div class="requests" role="group" aria-label="Preview a scripted edit">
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
          Pre-rendered in Mixframe.
          {{ asked ? asked.done : 'Select a look to compare it with the original.' }}
        </p>
      </div>
    </div>
  </section>
</template>
