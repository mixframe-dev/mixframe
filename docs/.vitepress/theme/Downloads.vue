<script setup lang="ts">
/** The apps this site was built with. Without any there is nothing to see. */
import { downloads, linkOf, NEEDS, sizeOf, SYSTEMS, systems } from './downloads';
</script>

<template>
  <div v-if="downloads.length" id="download" class="downloads">
    <section v-for="s in systems" :key="s" :data-system="s">
      <h3>{{ SYSTEMS[s] }}</h3>
      <p>{{ NEEDS[s] }}</p>
      <ul>
        <li v-for="d in downloads.filter((x) => x.target === s)" :key="d.name">
          <a :href="linkOf(d)" :download="d.name"
            ><b>Download {{ d.name.split('.').pop() }}</b
            ><span>{{ d.about }}</span
            ><span>{{ sizeOf(d) }}</span></a
          >
        </li>
      </ul>
    </section>
  </div>
</template>
