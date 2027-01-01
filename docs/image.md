# The image editor

`@mixframe/sdk/image` is an editor for pictures and designs, on the same platform and with the same API: open, adjust color, add text, shapes and effects, crop and export.

```js
import ImageEditor from '@mixframe/sdk/image';

const editor = await ImageEditor.create('#editor');
await editor.addDefaultAssetSources();
await editor.openImage('/beach.jpg'); // or a File
```

A crop hides the rest of the picture and can be taken back later. `editor.commands.run('image.crop', { x, y, width, height })` does the same from code, also [in Node](./rendering.md#in-node).

Simple mode is for quick fixes. Standard adds templates, elements, several pages, every size of a design at once and a brand kit. Pro adds selections, brushes, retouching, painted masks, adjustment layers and a history of steps. Every one of these is a command as well, so scripts and the assistant can do the same: `design.*`, `page.*`, `brand.*`, `area.*`, `brush.stroke`, `layer.*` and `image.*`.

Photoshop files (`.psd`, `.psb`) open with their layers, groups, masks, shapes, texts and adjustments, and `image.psd` saves one. What a file has that the editor doesn't is named when it opens. Lab and multichannel files can't be read. A text in a typeface that isn't available becomes a picture.
