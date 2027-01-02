---
layout: page
sidebar: false
title: Mixframe SDK
titleTemplate: Embeddable editors, editing commands and Node rendering
description: Embed the Mixframe video and image editors, automate edits through commands and MCP, and render in a browser or Node.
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

```js [Image]
import ImageEditor from '@mixframe/sdk/image';

const editor = await ImageEditor.create('#editor');
await editor.addDefaultAssetSources();
await editor.openImage('/poster.jpg');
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
