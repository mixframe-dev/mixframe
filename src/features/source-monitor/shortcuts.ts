import { shortcutKit } from '../../editor/kits/shortcut-kit';
import type { Mixframe } from '../../editor/sdk';
import { matchFrame, reverseMatch } from './open';

export function sourceMonitorShortcuts(sdk: Mixframe): void {
  const { on, sourced, has } = shortcutKit(sdk);

  on('source.insert', () => sdk.actions.run('source.insert'), sourced);
  on('source.overwrite', () => sdk.actions.run('source.overwrite'), sourced);
  on('source.toggle', () => sdk.actions.run('source.toggle'), sourced);
  on(
    'source.match',
    () => matchFrame(sdk),
    () => has('sourceMonitor'),
  );
  on('source.reverse-match', () => reverseMatch(sdk), sourced);
}
