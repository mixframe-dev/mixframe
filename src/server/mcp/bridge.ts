/**
 * Lets an outside agent work in the editor that is open in this tab. Off unless the host adds it. Start
 * `mixframe mcp --live` on the same computer; it prints the address and a one-time token to use here.
 */
import type { EditorPlugin } from '../../editor/api/types';

export interface BridgeOptions {
  url: string;
  token: string;
  /** Ask before anything changes. Return false to refuse. */
  confirm?: (tool: string, input: Record<string, unknown>) => boolean | Promise<boolean>;
  onState?: (connected: boolean) => void;
}
export function agentBridge(o: BridgeOptions): EditorPlugin {
  let source: EventSource | null = null;
  const abort = new AbortController();
  return {
    name: 'agent-bridge',
    version: '1.0.0',
    initialize({ cesdk: sdk }) {
      if (!sdk) {
        throw new TypeError('The bridge needs the editor');
      }
      const root = o.url.replace(/\/$/, '');
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${o.token}` };
      const post = (path: string, body: unknown): Promise<unknown> =>
        fetch(root + path, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: abort.signal,
        }).catch(() => {});
      let queue = Promise.resolve();
      // EventSource can't send headers, so the token is in the address here. It never leaves this computer.
      source = new EventSource(`${root}/events?token=${encodeURIComponent(o.token)}`);
      source.onopen = () => {
        o.onState?.(true);
        void post('/tools', { tools: sdk.tools.tools, guide: sdk.tools.guide });
      };
      source.onerror = () => o.onState?.(false);
      source.addEventListener('call', (e) => {
        const { id, name, input } = JSON.parse((e as MessageEvent).data);
        queue = queue.then(async () => {
          try {
            if (
              o.confirm &&
              !['read_scene', 'describe_types', 'look', 'find_assets'].includes(name) &&
              !(await o.confirm(name, input))
            ) {
              throw new Error('The person at the editor said no');
            }
            sdk.engine.editor.addUndoStep();
            const content = await sdk.tools.call(name, input, { signal: abort.signal });
            sdk.engine.editor.addUndoStep();
            await post('/result', { id, content });
          } catch (x) {
            await post('/result', { id, error: (x as Error).message });
          }
        });
      });
    },
    dispose() {
      abort.abort();
      source?.close();
      source = null;
    },
  };
}
