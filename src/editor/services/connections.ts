/** The cloud services someone connected with a key of their own, and the window where they do that. */
import { reactive } from 'vue';
import type { CloudId, Connection, Purpose } from '../../ai/services/cloud';
import { Inference, type InferenceState, type Keep } from '../../ai/inference';
import type { ModelRegistry } from '../../ai/registry/registry';
import type { Mixframe } from '../sdk';

export interface ConnectionsOptions {
  /** Which services to offer. Default: all of them. */
  services?: CloudId[];
  /** Which kinds of model to offer. Default: all of them. */
  purposes?: Purpose[];
  /** Where keys are kept: in this browser until they are removed (default), until the tab closes, or by functions of yours. */
  keep?:
    | 'browser'
    | 'session'
    | { load(): Promise<Connection[]> | Connection[]; save(list: Connection[]): Promise<void> | void };
}
export class Connections extends Inference {
  override readonly state = reactive<
    InferenceState & { open: boolean; /** The service it opens at. */ at: CloudId | null }
  >({ open: false, at: null, list: [], offers: {}, busy: {} });

  constructor(
    private readonly sdk: Mixframe,
    readonly options: ConnectionsOptions | null,
    /** Which models come first. */ registry?: ModelRegistry,
  ) {
    super({
      providers: sdk.providers,
      keep: (options ? (options.keep ?? 'browser') : 'memory') as Keep,
      ...(options?.services ? { services: options.services } : {}),
      ...(options?.purposes ? { purposes: options.purposes } : {}),
      ...(registry ? { models: () => registry } : {}),
    });
  }

  /** Whether people may connect services themselves. */
  get offered(): boolean {
    return this.options !== null;
  }

  /** Open the window, at one service or at the list of them. */
  show(service?: CloudId): void {
    this.state.at = service ?? null;
    this.state.open = true;
  }

  /** Whether people could connect something for one of these purposes. */
  covers(...purposes: Purpose[]): boolean {
    return (
      this.offered && this.services.some((id) => this.purposesOf(id).some((p) => purposes.includes(p.id)))
    );
  }

  /** Lines for people about the settings of a model. Without `all`, only what they should know: that they are a guess, or that some can't be set. */
  said(what: string, provider: string, all = false): string[] {
    const a = this.about(what, provider);
    const t = (x: string): string => this.sdk.i18n.translate(x);
    if (!a) {
      return [];
    }
    if (!a.sure && this.state.busy[`${provider.split(':')[0]}/takes`]) {
      return [t('Asking what this model takes…')];
    }
    return [
      ...(!a.sure
        ? [t('Usual settings. This model doesn’t say what it takes, so some may be ignored.')]
        : all
          ? [`${t('Settings from')} ${t(a.from)}`]
          : []),
      ...(a.left.length ? [`${t('Can’t be set here')}: ${a.left.join(', ')}`] : []),
    ];
  }
}
