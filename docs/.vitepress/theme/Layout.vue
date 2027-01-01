<script setup lang="ts">
import { withBase } from 'vitepress';
import Base from 'vitepress/theme-without-fonts';

const { Layout } = Base;
</script>

<template>
  <Layout>
    <template #nav-bar-content-after>
      <a class="to-app" :href="withBase('/app/')" target="_self">Open the app</a>
    </template>
  </Layout>
</template>
