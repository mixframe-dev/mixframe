import type { Mixframe } from './editor/sdk';
import { VideoEditor } from './products/video';
import { type ThemeSetting } from './editor/theme/theme';
import { type Configuration } from './editor/api/types';

/**
 * `<mixframe-editor>`. Set `config` before adding it to the page, then use `await element.ready` for the
 * full API. Children with a `slot` attribute replace that part of the interface.
 */
export class MixframeElement extends (globalThis.HTMLElement ?? (class {} as typeof HTMLElement)) {
  static observedAttributes = ['theme', 'src'];
  config: Configuration = {};
  editor: Mixframe | null = null;
  ready: Promise<Mixframe>;
  private look: ThemeSetting | string | null = null;
  /** A name or an object with colors, font and sizes. Can change at any time; the attribute takes the same as JSON. */
  get theme(): ThemeSetting | string | null {
    return this.look ?? this.getAttribute('theme');
  }

  set theme(v: ThemeSetting | string | null) {
    this.look = v;
    if (v && this.editor) {
      this.editor.ui.setTheme(v as ThemeSetting);
    }
  }

  private settle!: (e: Mixframe) => void;
  private fail!: (e: unknown) => void;
  private leaving = false;
  constructor() {
    super();
    this.ready = this.pending();
  }

  private pending(): Promise<Mixframe> {
    const p = new Promise<Mixframe>((ok, no) => {
      this.settle = ok;
      this.fail = no;
    });
    p.catch(() => {});
    return p;
  }

  async connectedCallback(): Promise<void> {
    this.leaving = false;
    if (this.editor) {
      return;
    }
    if (!this.style.display) {
      this.style.display = 'block';
    }
    try {
      const theme = this.theme as Configuration['theme'];
      const editor = (this.editor = await VideoEditor.create(this, {
        ...this.config,
        ...(theme ? { theme } : {}),
      }));
      await editor.addDefaultAssetSources();
      const src = this.getAttribute('src');
      if (src) {
        await editor.loadFromURL(src);
      } else if (!editor.home.active) {
        await editor.createVideoScene();
      }
      this.settle(editor);
      this.dispatchEvent(new CustomEvent('ready', { detail: editor }));
    } catch (e) {
      this.fail(e);
      this.dispatchEvent(new CustomEvent('error', { detail: e }));
    }
  }

  disconnectedCallback(): void {
    // Moving an element disconnects and reconnects it at once; only a real removal ends the editor.
    this.leaving = true;
    queueMicrotask(() => {
      if (!this.leaving || !this.editor) {
        return;
      }
      this.editor.dispose();
      this.editor = null;
      this.ready = this.pending();
    });
  }

  attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (!this.editor || !value) {
      return;
    }
    if (name === 'theme') {
      this.editor.ui.setTheme(value as ThemeSetting);
    } else {
      void this.editor.loadFromURL(value);
    }
  }
}
export function defineMixframe(tag = 'mixframe-editor'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
    customElements.define(tag, MixframeElement);
  }
}
defineMixframe();
declare global {
  interface HTMLElementTagNameMap {
    'mixframe-editor': MixframeElement;
  }
}
