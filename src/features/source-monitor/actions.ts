import { actionKit } from '../../editor/kits/action-kit';
import type { Mixframe } from '../../editor/sdk';
import type { SourceClip, Marks } from './SourceMonitor.vue';
import type { Take } from '../timeline/marks';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

export function sourceMonitorActions(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const ev = engine.runtime.evaluator;
  // --- source and record ---
  const loaded = (): SourceClip | null => sdk.ui.getGlobalStateValue<SourceClip | null>('nle.source', null);
  const put = async (
    mode: 'insert' | 'overwrite',
    take: Take = sdk.ui.getGlobalStateValue<Take>('nle.source.take', 'both'),
  ): Promise<void> => {
    const clip = loaded();
    const m = sdk.ui.getGlobalStateValue<Marks | null>('nle.source.marks', null);
    if (!clip) {
      sdk.ui.showNotification('Double-click a clip in the library first, to load it as the source');
      return;
    }
    const r = E.cuts.range;
    const whole = r && !r.open ? r.end - r.start : null;
    const made = await sdk.commands.run<Id>('timeline.edit', {
      uri: clip.uri,
      kind: clip.kind,
      name: clip.name,
      mode,
      take:
        clip.kind === 'audio' ||
        take === 'both' ||
        (take === 'sound' && !(await sdk.engine.runtime.probe(clip.uri)).hasAudio)
          ? 'both'
          : take,
      ...(m && m.from !== null ? { sourceIn: m.from } : {}),
      ...(m && m.to !== null ? { sourceOut: m.to } : {}),
      ...(m?.length ? { length: m.length } : {}),
      ...(clip.width && clip.height ? { width: clip.width, height: clip.height } : {}),
    });
    const short = whole === null ? 0 : whole - ev.duration(made);
    if (short > 0.05) {
      sdk.ui.showNotification({
        type: 'warning',
        message: `The source is ${short.toFixed(2)} s shorter than the part you marked on the timeline`,
      });
    }
  };
  const { a } = actionKit(sdk);

  a('source.insert', (take?: Take) => put('insert', take));
  a('source.overwrite', (take?: Take) => put('overwrite', take));
  a('source.toggle', () => {
    if (loaded()) {
      sdk.ui.setGlobalStateValue(
        'nle.viewer',
        sdk.ui.getGlobalStateValue('nle.viewer', 'source') === 'source' ? 'record' : 'source',
      );
    }
  });
  a('source.close', () => {
    sdk.ui.setGlobalStateValue('nle.source', null);
    sdk.root?.shadowRoot?.querySelector<HTMLElement>('.editor')?.focus();
  });
}
