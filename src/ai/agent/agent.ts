/** Lets a language model edit the document through the same tools everything else uses. */
import { ref, type Ref } from '@vue/reactivity';
import type { EditableDocument } from '../../core/document';
import type { Providers, RealtimeSession } from '../providers';
import type { AgentPart, AgentTool } from '../messages';
import type { AgentToolbox, HostTool } from './toolbox';

import type { AgentMessage, AgentModel } from '../messages';
export type {
  AgentMessage,
  AgentModel,
  AgentPart,
  AgentRequest,
  AgentTool,
  AgentToolCall,
} from '../messages';
export interface AgentConfiguration {
  /** Shorthand for a single `llm` provider. */
  model?: AgentModel;
  /** Added to the built-in instructions: brand rules, tone, what your users make. */
  instructions?: string;
  /** Your own abilities, such as searching a media library. */
  tools?: HostTool[];
  /** Model turns allowed per request. */
  maxTurns?: number;
}
export interface LogEntry {
  role: 'user' | 'assistant' | 'step' | 'error';
  text: string;
  failed?: boolean;
  undo?: boolean;
}

export class Agent {
  readonly log: Ref<LogEntry[]> = ref([]);
  readonly running = ref(false);
  /** The `llm` provider in use. Empty means the first. */
  readonly provider = ref('');
  readonly voice = ref<'off' | 'connecting' | 'listening' | 'thinking' | 'speaking'>('off');
  readonly messages: AgentMessage[] = [];
  private abort: AbortController | null = null;
  private live: {
    session: RealtimeSession | null;
    abort: AbortController;
    microphone: MediaStream | null;
  } | null = null;

  constructor(
    /** What it works on. Everything a request changes is one undo step. */
    private readonly document: EditableDocument,
    private readonly host: AgentToolbox,
    private readonly providers: Providers,
    private readonly config: AgentConfiguration = {},
  ) {
    if (config.model) {
      const { model } = config;
      providers.register('llm', {
        id: 'assistant',
        label: 'Assistant',
        run: (request, { signal }) => model({ ...request, signal }),
      });
    }
    for (const t of config.tools ?? []) {
      host.custom.set(t.name, t);
    }
  }

  /** Whether a language model is connected. */
  get available(): boolean {
    return this.providers.has('llm') && this.providers.allowed('llm');
  }

  get tools(): AgentTool[] {
    return this.host.tools;
  }

  get system(): string {
    return this.config.instructions ? `${this.host.guide}\n\n${this.config.instructions}` : this.host.guide;
  }

  private add(e: LogEntry): LogEntry {
    this.log.value.push(e);
    return this.log.value[this.log.value.length - 1]!;
  }

  /** Carry out a request. Everything it changes is one undo step. */
  async run(prompt: string): Promise<void> {
    if (this.running.value) {
      return;
    }
    const { document } = this;
    const abort = (this.abort = new AbortController());
    const { signal } = abort;
    this.running.value = true;
    document.addUndoStep();
    const steps = document.steps;
    const before = document.version;
    const from = this.messages.length;
    this.add({ role: 'user', text: prompt });
    this.messages.push({ role: 'user', content: [{ type: 'text', text: prompt }] });
    const call = (name: string, input: Record<string, unknown>): Promise<AgentPart[]> => {
      signal.throwIfAborted();
      return this.host.call(name, input, {
        signal,
        note: (text, failed) => void this.add({ role: 'step', text, ...(failed ? { failed } : {}) }),
      });
    };
    try {
      for (let turn = 0; ; turn++) {
        if (turn >= (this.config.maxTurns ?? 24)) {
          throw new Error('Stopped after too many steps');
        }
        let said: LogEntry | null = null;
        const input = { system: this.system, messages: this.messages, tools: this.tools, run: call };
        const all = this.providers.list('llm');
        const provider = all.some((p) => p.id === this.provider.value) ? this.provider.value : undefined;
        const reply = await this.providers.run('llm', input, {
          provider,
          signal,
          quiet: true,
          onText: (d) => {
            if (!d) {
              return;
            }
            said ??= this.add({ role: 'assistant', text: '' });
            said.text += d;
          },
        }).done;
        const text = (reply.text ?? '').trim();
        const toolCalls = reply.toolCalls ?? [];
        this.messages.push({ role: 'assistant', text: reply.text ?? '', toolCalls });
        if (said) {
          (said as LogEntry).text = text || (said as LogEntry).text;
        } else if (text) {
          this.add({ role: 'assistant', text });
        }
        if (!toolCalls.length) {
          break;
        }
        const results: Extract<AgentMessage, { role: 'tool' }>['results'] = [];
        for (const c of toolCalls) {
          signal.throwIfAborted();
          try {
            results.push({ id: c.id, content: await call(c.name, c.input) });
          } catch (e) {
            if (signal.aborted) {
              throw e;
            }
            results.push({
              id: c.id,
              content: [{ type: 'text', text: (e as Error).message }],
              isError: true,
            });
          }
        }
        this.messages.push({ role: 'tool', results });
      }
    } catch (e) {
      // Drop the unfinished exchange so the next request starts from a valid conversation.
      this.messages.length = from;
      this.add(
        signal.aborted
          ? { role: 'assistant', text: 'Stopped.' }
          : { role: 'error', text: (e as Error).message },
      );
    } finally {
      if (document.version !== before) {
        document.addUndoStep();
        document.squash(steps);
        if (document.steps > steps) {
          this.log.value[this.log.value.length - 1]!.undo = true;
        }
      }
      this.running.value = false;
      this.abort = null;
    }
  }

  stop(): void {
    this.abort?.abort();
    this.hangUp();
  }

  clear(): void {
    this.stop();
    this.messages.length = 0;
    this.log.value = [];
  }

  /** Whether a live conversation is possible. */
  get canTalk(): boolean {
    return this.providers.list('realtime').some((p) => p.connect) && this.providers.allowed('realtime');
  }

  /** Talk to the editor. The provider owns the connection; the editor supplies the microphone, instructions and tools. */
  async talk(provider?: string): Promise<void> {
    if (this.live) {
      return;
    }
    const p = this.providers.get('realtime', provider);
    const live = (this.live = {
      session: null as RealtimeSession | null,
      abort: new AbortController(),
      microphone: null as MediaStream | null,
    });
    this.voice.value = 'connecting';
    const lines = new Map<string, LogEntry>();
    try {
      live.microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (live.abort.signal.aborted) {
        live.microphone.getTracks().forEach((t) => t.stop());
        return;
      }
      const session = await p.connect!({
        microphone: live.microphone,
        system: this.system,
        tools: this.tools,
        signal: live.abort.signal,
        run: async (name, input) => {
          const parts = await this.host.call(name, input, {
            signal: live.abort.signal,
            note: (text, failed) => void this.add({ role: 'step', text, ...(failed ? { failed } : {}) }),
          });
          this.document.addUndoStep();
          return parts.map((x) => (x.type === 'text' ? x.text : '(a picture)')).join('\n');
        },
        onText: (role, text, done) => {
          let e = lines.get(role);
          if (!e) {
            lines.set(role, (e = this.add({ role, text: '' })));
          }
          e.text = text;
          if (done) {
            lines.delete(role);
          }
        },
        onState: (s) => {
          if (this.live === live) {
            this.voice.value = s;
          }
        },
        onClose: (error) => {
          if (this.live !== live) {
            return;
          }
          if (error) {
            this.add({ role: 'error', text: error.message });
          }
          this.hangUp();
        },
      });
      if (this.live !== live) {
        session.close();
        return;
      }
      live.session = session;
      if (this.voice.value === 'connecting') {
        this.voice.value = 'listening';
      }
    } catch (e) {
      if (this.live === live) {
        this.hangUp();
        this.add({
          role: 'error',
          text:
            (e as Error).name === 'NotAllowedError'
              ? 'The microphone is blocked for this page'
              : (e as Error).message,
        });
      }
    }
  }

  hangUp(): void {
    const { live } = this;
    this.live = null;
    this.voice.value = 'off';
    live?.abort.abort();
    live?.session?.close();
    live?.microphone?.getTracks().forEach((t) => t.stop());
  }
}
