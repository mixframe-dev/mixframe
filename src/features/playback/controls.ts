import { clock } from '../../editor/components/clock';
import { barKit } from '../../editor/kits/bar-kit';
import type { Mixframe } from '../../editor/sdk';

export function playbackControls(sdk: Mixframe): void {
  const { ui, engine } = sdk;
  const B = engine.block;
  const { button, page, run } = barKit(sdk);

  ui.registerComponent('ly.img.video.timeline.playPause', ({ builder: b }) => {
    // The record viewer above has these already, frame steps included.
    if (ui.hasFeature('recordControls') && !ui.model.phone) {
      return;
    }
    const p = page();
    const on = p !== null && B.isPlaying(p);
    const go = (t: number) => (): void => {
      if (p !== null) {
        B.setPlaybackTime(p, t);
      }
    };
    b.Button('start', { icon: 'start', tooltip: 'Go to start', variant: 'plain', onClick: go(0) });
    b.Button('play', {
      icon: on ? 'pause' : 'play',
      tooltip: on ? 'Pause' : 'Play',
      shortcut: sdk.shortcuts.label('video.playPause'),
      color: 'accent',
      onClick: run('video.playPause'),
    });
    b.Button('end', {
      icon: 'end',
      tooltip: 'Go to end',
      variant: 'plain',
      onClick: go(p === null ? 0 : Math.max(0, B.getDuration(p) - 0.001)),
    });
  });
  ui.registerComponent('ly.img.video.timeline.playbackInfo', ({ builder: b }) =>
    b.Element('time', {
      mount: (el) => {
        el.innerHTML = '<span class="time"><b></b><i></i></span>';
        const now = el.querySelector('b')!;
        const total = el.querySelector('i')!;
        let frame = 0;
        const draw = (): void => {
          frame = requestAnimationFrame(draw);
          const p = page();
          const s = engine.scene.get();
          const fps = s === null ? 30 : B.getFloat(s, 'scene/frameRate');
          for (const [node, t] of [
            [now, sdk.clock.value],
            [total, p === null ? 0 : B.getDuration(p)],
          ] as const) {
            const text = clock(t, fps);
            if (node.textContent !== text) {
              node.textContent = text;
            }
          }
        };
        draw();
        return () => cancelAnimationFrame(frame);
      },
    }),
  );
  button('ly.img.video.timeline.loop', () => ({
    icon: 'loop',
    tooltip: engine.runtime.looping ? 'Looping is on' : 'Loop playback',
    about: 'Starts over at the end, or at the out point when one is set',
    isActive: engine.runtime.looping,
    onClick: () => {
      engine.runtime.setLoop(!engine.runtime.looping);
      sdk.invalidate();
    },
  }));
}
