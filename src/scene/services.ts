/**
 * Everything the editor can hand to a backend, as interfaces. Each part is optional and is either
 * callbacks or an address. Nothing here assumes a storage service, database, queue or host.
 */
import type { ProviderHooks, Result, RunContext, UsageRequest } from '../ai/providers';
import type { HeadersSource } from '../core/http';
import type { MediaRef } from '../core/schema/fields';
import type { ProjectSource, StorageSource, StoredFile } from '../storage/storage';
import type { Collaboration, Person } from './collaboration/collaboration';

export type Callable<I> =
  | ((input: I, context: RunContext) => Promise<Result> | Result)
  | { endpoint: string; headers?: HeadersSource };
export interface Services {
  storage?: StorageSource;
  projects?: ProjectSource;
  /** Render away from this device. Gets the scene and export options; returns the finished file. */
  render?: Callable<{ scene: string; options: Record<string, unknown> }>;
  /** Make a lighter or readable copy of a file. `proxy` copies are used for editing, never for export. */
  media?: Callable<{ task: 'proxy' | 'transcode'; media: MediaRef }>;
  /** Your own queue, for providers that give neither `run` nor `endpoint`. */
  jobs?: { run: NonNullable<ProviderHooks['runner']> };
  auth?: {
    user?: Person;
    /** Sent with every endpoint call. */
    headers?: HeadersSource;
    /** `command:clip.delete`, `provider:text-to-video`… Return false to hide it. */
    can?(permission: string): boolean;
  };
  /** Search across the host's media, shown in the library. */
  search?: (query: {
    text: string;
    page: number;
    perPage: number;
  }) => Promise<{ items: (StoredFile & { id: string; label?: string })[]; total: number; nextPage?: number }>;
  collaboration?: Collaboration;
  usage?: {
    allow?(request: UsageRequest): boolean | string | Promise<boolean | string>;
    record?: ProviderHooks['record'];
  };
  log?(event: { name: string; [detail: string]: unknown }): void;
}
