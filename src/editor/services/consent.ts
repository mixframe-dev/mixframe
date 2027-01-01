/** What people have to agree to first: copying a voice, and downloading a model. */
import type { Connected } from '../../ai/providers';
import { ProviderError } from '../../core/http';
import type { Mixframe } from '../sdk';

const VOICES = 'voices/allowed';

export class Consent {
  private readonly downloads = new Set<string>();
  constructor(private readonly sdk: Mixframe) {}

  /** Whether someone said, in this project, that the people speaking agreed to have their voices copied. */
  get voices(): boolean {
    const { scene, block } = this.sdk.engine;
    const id = scene.get();
    return id !== null && block.hasMetadata(id, VOICES);
  }

  allowVoices(): void {
    const { scene, block } = this.sdk.engine;
    const id = scene.get();
    if (id !== null && !this.voices) {
      block.setMetadata(id, VOICES, new Date().toISOString());
    }
  }

  /** Stops a voice from being copied before anyone agreed to it. */
  needVoices(): void {
    if (!this.voices) {
      throw new ProviderError('Someone has to confirm first that the speaker agreed to this', {
        code: 'consent',
      });
    }
  }

  /** Asks before a model that has to be downloaded first. False when the answer was no. */
  async download(type: string, provider: Connected): Promise<boolean> {
    const key = `${type}/${provider.id}`;
    if (this.downloads.has(key)) {
      return true;
    }
    const need = await provider.setup?.();
    if (!need) {
      return true;
    }
    const size =
      need.bytes < 1e9 ? `${Math.round(need.bytes / 1e6)} MB` : `${(need.bytes / 1e9).toFixed(1)} GB`;
    const { ui } = this.sdk;
    const yes = await new Promise<boolean>((answer) => {
      const button = (label: string, value: boolean) => ({
        label,
        onClick: ({ id }: { id: string }) => {
          ui.closeDialog(id);
          answer(value);
        },
      });
      ui.showDialog({
        type: 'info',
        content: { title: `Download ${size}?`, message: need.about ?? 'This is needed once.' },
        cancel: button('Not now', false),
        actions: button('Download', true),
      });
    });
    if (yes) {
      this.downloads.add(key);
    }
    return yes;
  }
}
