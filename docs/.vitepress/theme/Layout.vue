<script setup lang="ts">
import { withBase } from 'vitepress';
import Base from 'vitepress/theme-without-fonts';

const { Layout } = Base;
</script>

<template>
  <Layout>
    <template #nav-bar-content-after>
      <a class="to-app" :href="withBase('/app/')" target="_self"
        ><span class="wide-launch">Launch Mixframe</span><span class="compact-launch">Launch</span></a
      >
    </template>
  </Layout>
</template>
