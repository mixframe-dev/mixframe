<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Area, Icon, report } from '../../editor/components/builder';
import type { Mixframe } from '../../editor/sdk';
import ConnectCard from '../generate/ConnectCard.vue';
import { suggestions } from './suggestions';

const { sdk } = defineProps<{ sdk: Mixframe }>();
const t = (s: string): string => sdk.i18n.translate(s);
const { agent } = sdk;
const ready = computed(() => {
  sdk.watchDocument();
  return agent.available;
});
const models = computed(() => {
  sdk.watchDocument();
  return sdk.providers.list('llm');
});
const voice = computed(() => {
  sdk.watchDocument();
  return agent.canTalk;
});
const talking = computed(() => agent.voice.value !== 'off');
const draft = ref('');
const log = ref<HTMLElement>();
const ideas = computed(() => {
  sdk.watchDocument();
  return suggestions(sdk);
});
const entries = computed(() => agent.log.value);
const working = computed(() => agent.running.value);
watch(entries, () => void nextTick(() => log.value?.scrollTo({ top: 1e9, behavior: 'smooth' })), {
  deep: true,
});
async function send(): Promise<void> {
  const text = draft.value.trim();
  if (!text || !ready.value || working.value) {
    return;
  }
  draft.value = '';
  await agent.run(text);
}
async function apply(run: () => unknown): Promise<void> {
  try {
    await run();
    sdk.engine.editor.addUndoStep();
  } catch (e) {
    report(sdk, e);
  }
}
</script>

<template>
  <div class="assistant">
    <div ref="log" class="scroll">
      <template v-if="!entries.length">
        <ConnectCard
          v-if="!ready && !voice && sdk.connections.covers('chat')"
          :sdk="sdk"
          about="The assistant edits when you ask it in plain words."
          :purposes="['chat']"
        />
        <p class="note">
          {{
            t(
              ready
                ? 'Describe an edit, or start with one of these. Each is a single undo step.'
                : sdk.engine.runtime.evaluator.still
                  ? 'Quick edits for this picture. Each is a single undo step.'
                  : 'Quick edits for this timeline. Each is a single undo step.',
            )
          }}
        </p>
        <Area v-for="s in ideas" :key="s.title" :sdk name="assistant-suggestion" :data="s as never">
          <button type="button" class="idea" @click="apply(s.run)">
            <Icon :name="s.icon" :sdk="sdk" /><span
              ><strong>{{ t(s.title) }}</strong
              ><small>{{ t(s.detail) }}</small></span
            ><em>{{ s.count }}</em>
          </button>
        </Area>
        <p v-if="!ideas.length" class="note">
          {{
            t(
              sdk.engine.runtime.evaluator.still
                ? 'No quick edits for this picture right now.'
                : 'Nothing to tidy right now. Fixes for things like gaps, hard cuts or music that runs long show up here.',
            )
          }}
        </p>
      </template>
      <Area v-for="(m, i) in entries" :key="i" :sdk name="assistant-message" :data="m as never">
        <div class="message" :class="m.role">
          <span v-if="m.role === 'step'" class="step"
            ><Icon :name="m.failed ? 'warning' : 'check'" :sdk="sdk" />{{ m.text }}</span
          ><template v-else>{{ m.text }}</template
          ><button
            v-if="m.undo"
            type="button"
            class="button plain"
            @click="
              sdk.engine.editor.undo();
              m.undo = false;
            "
          >
            {{ t('Undo') }}
          </button>
        </div>
      </Area>
      <div v-if="working" class="waiting"><span class="spinner" />{{ t('Working') }}</div>
    </div>
    <div v-if="talking" class="talk" role="status">
      <i :class="agent.voice.value" /><span>{{
        t(
          {
            connecting: 'Connecting',
            listening: 'Listening',
            thinking: 'Thinking',
            speaking: 'Speaking',
            off: '',
          }[agent.voice.value],
        )
      }}</span
      ><button type="button" class="button regular" @click="agent.hangUp()">{{ t('End') }}</button>
    </div>
    <label v-if="ready && models.length > 1" class="model"
      ><span>{{ t('Model') }}</span
      ><select
        :value="agent.provider.value || models[0]!.id"
        @change="agent.provider.value = ($event.target as HTMLSelectElement).value"
        @keydown.stop
      >
        <option v-for="p in models" :key="p.id" :value="p.id">{{ p.label ?? p.id }}</option>
      </select></label
    >
    <form v-if="ready || (voice && !talking)" class="composer" @submit.prevent="send">
      <textarea
        v-if="ready"
        v-model="draft"
        rows="2"
        :placeholder="t('Describe an edit')"
        :aria-label="t('Describe an edit')"
        @keydown.stop="
          $event.key === 'Enter' &&
          !$event.shiftKey &&
          !$event.isComposing &&
          ($event.preventDefault(), send())
        "
      />
      <button
        v-if="voice && !talking && !working"
        type="button"
        class="round quiet"
        :aria-label="t('Talk')"
        :title="t('Talk')"
        @click="agent.talk()"
      >
        <Icon name="mic" :sdk="sdk" />
      </button>
      <button v-if="working" type="button" class="round" :aria-label="t('Stop')" @click="agent.stop()">
        <Icon name="stop" :sdk="sdk" />
      </button>
      <button v-else-if="ready" type="submit" class="round" :aria-label="t('Send')" :disabled="!draft.trim()">
        <Icon name="send" :sdk="sdk" />
      </button>
    </form>
  </div>
</template>
