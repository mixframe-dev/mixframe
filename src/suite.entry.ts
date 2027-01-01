import type { Mixframe } from './editor/sdk';
import { Suite, type SuiteConfiguration } from './products/suite';
import type { AppName } from './products/suite/apps';

export { Suite, Suite as default } from './products/suite';
export type { SuiteConfiguration } from './products/suite';
export { ALL_APPS } from './products/suite/apps';
export type { AppName, SuiteApp } from './products/suite/apps';
export type { Configuration, LaunchOptions, PlacesConfig, Starter } from './editor/api/types';

/** `<mixframe-suite use="video image">`. Set `config` before adding it to the page, then use `await element.ready`. */
export class MixframeSuiteElement extends (globalThis.HTMLElement ?? (class {} as typeof HTMLElement)) {
  config: Partial<SuiteConfiguration> = {};
  suite: Suite | null = null;
  ready: Promise<Suite> = Promise.reject(new Error('Not on the page yet'));
  private leaving = false;
  constructor() {
    super();
    this.ready.catch(() => {});
  }

  /** The editor that is open now. */
  get editor(): Mixframe | null {
    return this.suite?.editor ?? null;
  }

  connectedCallback(): void {
    this.leaving = false;
    if (this.suite) {
      return;
    }
    if (!this.style.display) {
      this.style.display = 'block';
    }
    const theme = this.getAttribute('theme') as SuiteConfiguration['theme'] | null;
    this.ready = Suite.create(this, {
      ...this.config,
      use: this.config.use ?? ((this.getAttribute('use') ?? '').split(/[\s,]+/).filter(Boolean) as AppName[]),
      ...(theme ? { theme } : {}),
    });
    this.ready.then(
      (suite) => {
        this.suite = suite;
        this.dispatchEvent(new CustomEvent('ready', { detail: suite }));
        this.end();
      },
      (e: unknown) => this.dispatchEvent(new CustomEvent('error', { detail: e })),
    );
  }

  disconnectedCallback(): void {
    // Moving an element disconnects and reconnects it at once; only a real removal ends it.
    this.leaving = true;
    queueMicrotask(() => this.end());
  }

  private end(): void {
    if (this.leaving && this.suite) {
      this.suite.dispose();
      this.suite = null;
    }
  }
}
export function defineMixframeSuite(tag = 'mixframe-suite'): void {
  if (typeof customElements !== 'undefined' && !customElements.get(tag)) {
    customElements.define(tag, MixframeSuiteElement);
  }
}
defineMixframeSuite();
declare global {
  interface HTMLElementTagNameMap {
    'mixframe-suite': MixframeSuiteElement;
  }
}
