import type { Mixframe } from '../../editor/sdk';
import type { DesignBlockId } from '../../scene/document/types';

type Id = DesignBlockId;

/** Open the footage behind a clip in the source viewer, with the part that is used marked, as a double-click does. False for clips without footage. */
export function openInSource(sdk: Mixframe, id: Id, at?: number): boolean {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const m = E.mediaOf(id);
  if (m === null || !sdk.ui.hasFeature('sourceMonitor')) {
    return false;
  }
  const audio = B.getType(id).endsWith('/audio');
  const uri = B.getString(m, audio ? 'audio/fileURI' : 'fill/video/fileURI');
  const length = ev.duration(id);
  const a = ev.sourceAt(m, 0);
  const b = ev.sourceAt(m, Math.max(0, length - 0.001));
  const from = Math.max(0, Math.min(a, b));
  const to = Math.max(a, b);
  const time = at !== undefined && at >= 0 && at <= length ? ev.sourceAt(m, at) : from;
  sdk.ui.setGlobalStateValue('nle.viewer', 'source');
  sdk.ui.setGlobalStateValue('nle.source.tab', 'picture');
  sdk.ui.setGlobalStateValue('nle.source', {
    uri,
    kind: audio ? 'audio' : 'video',
    name: sdk.utils.generateBlockName(id),
    at: time,
    from,
    to,
    clip: id,
    width: audio ? 0 : B.getInt(m, 'fill/video/width'),
    height: audio ? 0 : B.getInt(m, 'fill/video/height'),
    duration: B.getAVResourceTotalDuration(m),
  });
  return true;
}

/** Go to where the frame in the source viewer is used on the timeline. */
export function reverseMatch(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const s = sdk.ui.getGlobalStateValue<{ uri: string } | null>('nle.source', null);
  const at = sdk.root?.shadowRoot?.querySelector<HTMLVideoElement>('.source video')?.currentTime ?? 0;
  if (!s) {
    return;
  }
  for (const c of E.cuts
    .tracks()
    .reverse()
    .flatMap((t) => E.cuts.clips(t))) {
    const m = E.mediaOf(c);
    if (m === null || E.markers.uriOf(c) !== s.uri) {
      continue;
    }
    const length = ev.duration(c);
    for (let t = 0; t < length; t += 1 / 60) {
      if (Math.abs(ev.sourceAt(m, t) - at) < 1 / 48) {
        B.setPlaybackTime(E.page()!, ev.start(c) + t);
        engine.store.select([c]);
        sdk.ui.setGlobalStateValue('nle.viewer', 'record');
        return;
      }
    }
  }
  sdk.ui.showNotification('This frame is not used on the timeline');
}

/** Show the footage behind the clip under the playhead, at the same frame. */
export function matchFrame(sdk: Mixframe): void {
  const { engine, edits: E } = sdk;
  const B = engine.block;
  const ev = engine.runtime.evaluator;
  const at = E.now();
  const under = (id: Id): boolean => ev.isActive(id, at) && E.mediaOf(id) !== null;
  const id =
    B.findAllSelected().find(under) ??
    E.cuts
      .tracks()
      .reverse()
      .flatMap((t) => E.cuts.clips(t))
      .find(under);
  if (id === undefined) {
    return;
  }
  const m = E.mediaOf(id)!;
  const audio = B.getType(id).endsWith('/audio');
  sdk.ui.setGlobalStateValue('nle.viewer', 'source');
  sdk.ui.setGlobalStateValue('nle.source', {
    uri: B.getString(m, audio ? 'audio/fileURI' : 'fill/video/fileURI'),
    kind: audio ? 'audio' : 'video',
    name: sdk.utils.generateBlockName(id),
    at: ev.sourceAt(m, at - ev.start(id)),
    width: audio ? 0 : B.getInt(m, 'fill/video/width'),
    height: audio ? 0 : B.getInt(m, 'fill/video/height'),
    duration: B.getAVResourceTotalDuration(m),
  });
}
