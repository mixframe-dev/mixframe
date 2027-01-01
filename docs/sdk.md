---
layout: page
sidebar: false
title: Mixframe SDK
titleTemplate: Add a video and image editor to your product
description: Give your users a complete video and image editor inside your own app, with your brand, your storage and your AI models.
---

<Sdk>
<template #code>

::: code-group

```js [JavaScript]
import Mixframe from '@mixframe/sdk';

const editor = await Mixframe.create('#editor', {
  theme: { mode: 'dark', accent: '#5b8cff' },
  places: { browser: true, folder: true },
});
await editor.addDefaultAssetSources();
```

```html [HTML]
<mixframe-editor theme="dark" style="height: 100vh"></mixframe-editor>

<script type="module">
  import '@mixframe/sdk/element';
  const editor = await document.querySelector('mixframe-editor').ready;
</script>
```

```vue [Vue]
<script setup>
import Editor from '@mixframe/sdk/vue';
</script>

<template>
  <Editor :config="{ theme: 'dark' }" @ready="(editor) => editor.addDefaultAssetSources()" />
</template>
```

```js [Both editors]
import { Suite } from '@mixframe/sdk/suite';

await Suite.create('#editor', {
  use: ['image', 'video'],
  places: { browser: true },
});
```

:::

</template>
</Sdk>
