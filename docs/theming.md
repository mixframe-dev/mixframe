# Look, slots and panels

Everything you see can be restyled, replaced or added to.

## Theme

Pass a name, or an object with whatever you want to match your product. It works the same in the config, as the Vue component's `theme` prop, and on the element, and can change at any time.

```js
const theme = {
  mode: 'dark',                     // or 'light', 'system', 'dark-high-contrast', 'light-high-contrast'
  accent: '#5b8cff',                // selection, sliders and the main button; its text color follows
  background: '#0d1220',            // panels, buttons and hover shades follow from it
  radius: 12, font: 'Inter, sans-serif', fontSize: 13, controlHeight: 32,
  clips: { video: '#4c7299', audio: '#47815c' },
  light: { background: '#eef1f7' }, // only while the light look is on
};
await Mixframe.create('#editor', { theme });
editor.ui.setTheme({ ...theme, accent: '#ff5a4f' });  // later
editor.ui.setTheme('light');                          // a name keeps your colors
editor.ui.setTheme('premiere');                       // or 'final-cut', 'avid': the colors editors know from there
```

```html
<Editor :theme="theme" />
<mixframe-editor theme='{"mode":"light","accent":"#0f7b6c"}'></mixframe-editor>
```

Every value: `accent`, `onAccent`, `background`, `surface`, `raised`, `hover`, `line`, `text`, `muted`, `faint`, `danger`, `radius`, `font`, `fontSize`, `controlHeight`, `gap`, `buttonRadius`, `shadow`, `playhead`, `selection`, `timeline`, `timecode`, and `clips` with `video`, `image`, `text`, `shape`, `audio` and `group`. `LOOKS` has the three named looks as objects to build on. Types: `Theme`, `ThemeTokens`, `LookName`. An unknown name warns in the console. The default follows Apple's conventions: San Francisco on Apple devices, Inter (embedded) elsewhere.

## Clip colors

`clips` colors the timeline by what a clip is: `video`, `image`, `text`, `shape`, `audio`, and `group` for nests and adjustment layers. A project can have its own, under Project > Clip colors, or with `editor.edits.colors.set({ audio: '#3bcb98' })`; null goes back to the theme. They are saved with the project, and a label on a single item still wins.

The same values can be set from a stylesheet, as CSS variables on the page: `--nle-accent`, `--nle-on-accent`, `--nle-ground`, `--nle-surface`, `--nle-raised`, `--nle-hover`, `--nle-line`, `--nle-text`, `--nle-muted`, `--nle-faint`, `--nle-radius`, `--nle-gap`, `--nle-pill`, `--nle-playhead`, `--nle-selection`, `--nle-timeline`, `--nle-timecode`, `--nle-font` and `--nle-clip-{video,image,text,shape,audio,group}`. For anything else, `config.ui.css` or `editor.addStyles(css)` adds rules inside the editor.

## Slots

Slots replace a part of the interface. Add `:before` or `:after` to a name to put something beside it instead.

| Slot | `data` |
| --- | --- |
| `navigation-bar`, `dock`, `canvas`, `inspector`, `assistant`, `timeline`, `timeline-controls` | |
| `command-palette`, `canvas-menu`, `canvas-overlay`, `empty-state`, `timeline-corner`, `timeline-ruler` | |
| `panel` | `id`, `payload` |
| `library-card` | `asset`, `sourceId`, `select()` |
| `timeline-track-header` | `id`, `name`, `muted`, `hidden`, `locked` |
| `timeline-clip` | `id`, `kind`, `name`, `start`, `duration`, `selected`, `width`, `job` |
| `assistant-suggestion`, `assistant-message`, `notification`, `dialog` | the item |
| the id of any registered component, such as `ly.img.inspector.transform` | its payload |

```js
// Your own DOM. It lives in your page, so your stylesheet applies to it.
editor.ui.setSlot('timeline-track-header', (element, { data }) => {
  element.textContent = data.name;
  return { update: ({ data }) => { element.textContent = data.name; }, destroy() {} };
});
// Or the editor's own controls.
editor.ui.setSlot('inspector:after', { render: ({ builder }) => builder.Button('brand', { label: 'Apply brand', onClick: applyBrand }) });
```

In HTML, the first two rows also work as plain slots: `<mixframe-editor><div slot="empty-state">…</div></mixframe-editor>`. In Vue, they are all named slots.

## Panels and buttons



```js
editor.ui.registerPanel('brand.panel', ({ builder, engine, state }) => {
  const size = state('size', 40);
  builder.Section('logo', { title: 'Logo', children: () => {
    builder.Slider('size', { inputLabel: 'Size', min: 10, max: 100, value: size.value, setValue: size.setValue });
  } });
});
editor.ui.registerComponent('brand.dock', ({ builder }) => builder.Button('brand', { label: 'Brand', icon: 'shapes', variant: 'plain', onClick: () => editor.ui.openPanel('brand.panel') }));
editor.ui.insertOrderComponent({ in: 'ly.img.dock', position: 'end' }, 'brand.dock');
```

The builder has Button, ButtonGroup, Checkbox, ColorInput, Component, Dropdown, Element, Heading, Library, MediaPreview, NumberInput, Section, Select, Separator, Slider, Spinner, Tabs, Text, TextArea and TextInput. `Element` mounts anything of your own. `ui.unstable_registerCustomPanel` gives you an empty panel for another framework.

Bars are ordered lists: `ly.img.navigation.bar`, `ly.img.dock`, `ly.img.inspector.bar`, `ly.img.canvas.menu`, `ly.img.canvas.bar` and `ly.img.video.timeline.controls.bar`. Read and change them with `getComponentOrder`, `setComponentOrder`, `insertOrderComponent`, `updateOrderComponent` and `removeOrderComponent`.

Also there: `editor.feature.disable('ly.img.dock')` to hide parts, `editor.actions.register('exportDesign', fn)` to replace what a button does, `editor.shortcuts.set(…)`, and `editor.i18n.setTranslations({ de: { Export: 'Exportieren' } })`, where the English text is the key.

## Presets and features



```js
Mixframe.create('#editor', { ui: { preset: 'minimal', features: { shapes: false } } });
editor.ui.setPreset('advanced');
editor.ui.setFeature('masks', false);
```

Presets are `minimal`, `default` and `advanced`; people see them as Simple, Standard and Pro. Every feature has its own switch: [docs/interface.md](./interface.md) lists them. Since 0.7.0 `default` shows less than before; `advanced` has everything the earlier versions showed.

## Media library



```js
editor.engine.asset.addSource({
  id: 'stock',
  findAssets: async ({ query, page, perPage }) => searchMyLibrary(query, page, perPage), // { assets, total, currentPage, nextPage }
});
editor.ui.updateAssetLibraryEntry('ly.img.media', (entry) => ({ sourceIds: ['stock', ...entry.sourceIds] }));
```

## Fonts

`editor.ui.setGlobalStateValue('typefaces', [{ name: 'Brand Sans', fonts: [{ uri: '/brand.woff2', weight: 'bold' }] }])`. The built-in list uses fonts already on the viewer's device, which can differ between machines; add your own fonts if every export must match.
