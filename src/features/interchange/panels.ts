import type { Mixframe } from '../../editor/sdk';
import { installHandoff } from './interchange';

export function interchangePanels(sdk: Mixframe): void {
  installHandoff(sdk);
}
