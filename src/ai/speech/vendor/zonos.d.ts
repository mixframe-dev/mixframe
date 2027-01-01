export interface Progress { models: string[]; loaded: number; total: number; fetched: number }
export const engine: { init(progress: (p: Progress) => void, options?: { base?: string; cache?: boolean }): Promise<void>; onFatal(fn: (message: string) => void): void; onEncoderProgress(fn: (p: Progress) => void): void };
export function localFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
