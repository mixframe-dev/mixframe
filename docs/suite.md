# Several editors in one

One editor is the default. To offer several, with a page in front to choose from, name them:

```js
import { Suite } from '@mixframe/sdk/suite';

const suite = await Suite.create('#editor', {
  use: ['image', 'video'],
  places: { browser: true }, // shared by all
  apps: { image: { ui: { preset: 'advanced' } } }, // for one of them
});
```

Each editor takes the settings it takes by itself, and is loaded when it is first opened. With `places`, the front page also shows the latest projects of all of them. With one name in `use` that editor opens at once and there is no front page. An unknown name is an error that lists what there is.

`suite.open('video')`, `suite.home()` and `suite.editor` do the same from code, and `onOpen(editor, app)` runs whenever one has opened. An editor of your own goes in the list as `{ id, label, about, load }`. In HTML it is `<mixframe-suite use="image video">`, in Vue `<MixframeSuite :use="['image', 'video']" />` from `@mixframe/sdk/vue`.
