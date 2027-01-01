import type { Builder } from '../../editor/components/builder';
import { type Prop, inspectorKit } from '../../editor/inspector/inspector-kit';
import { propertyControl } from '../../editor/inspector/property-control';
import type { Mixframe } from '../../editor/sdk';
import { SOUND_PRESETS } from '../../media/audio/presets';
import type { DesignBlockId } from '../../scene/document/types';
import { roleOf } from '../../scene/sound/ducking';

type Id = DesignBlockId;

export function mixerInspector(sdk: Mixframe): void {
  const { ui, engine, edits: E } = sdk;
  const B = engine.block;
  /** How far down: worked out until someone moves it. `now` is what it comes to at the moment. */
  const duckAmount = (b: Builder, set: number, now: number, put: (v: number) => void): void => {
    b.Slider('amount', {
      inputLabel: 'Down by dB',
      value: set || now,
      min: 0,
      max: 40,
      step: 0.5,
      setValue: (v) => put(Math.max(0.5, v)),
    });
    if (set) {
      b.Button('auto', {
        label: 'Back to automatic',
        onClick: () => {
          put(0);
          engine.editor.addUndoStep();
        },
      });
    } else {
      b.Text('auto.note', {
        content: now
          ? 'Automatic: just enough for the other sound to be clear.'
          : 'Automatic. Move it to set your own amount.',
      });
    }
  };
  /** EQ and compression, the same on clips and tracks. */
  const tone = (b: Builder, p: Prop, id: Id, track: boolean): void => {
    const s = (n: string): string => `sound/${n}`;
    b.Select('preset', {
      inputLabel: 'Preset',
      value: '',
      values: [{ id: '', label: 'Choose…' }, ...SOUND_PRESETS.map((x) => ({ id: x.id, label: x.label }))],
      setValue: (v) => {
        if (v) {
          E.sound(id, SOUND_PRESETS.find((x) => x.id === v)!.values, true);
        }
      },
    });
    p(id, s('gain'), { label: 'Gain', step: 0.5 });
    if (!track) {
      p(id, s('pan'), { label: 'Pan', factor: 100 });
    }
    p(id, s('eq/enabled'), { label: 'Equalizer' });
    if (B.getBool(id, s('eq/enabled'))) {
      p(id, s('eq/lowCut'), { label: 'Low cut', step: 5 });
      for (const [n, l] of [
        ['low', 'Low'],
        ['lowMid', 'Low mid'],
        ['highMid', 'High mid'],
        ['high', 'High'],
      ] as const) {
        p(id, s(`eq/${n}/gain`), { label: `${l} dB`, step: 0.5 });
        if (B.getFloat(id, s(`eq/${n}/gain`)) !== 0) {
          p(id, s(`eq/${n}/frequency`), { label: 'at Hz', step: 10 });
          if (n.endsWith('Mid')) {
            p(id, s(`eq/${n}/q`), { label: 'width', step: 0.1 });
          }
        }
      }
      p(id, s('eq/highCut'), { label: 'High cut', step: 100 });
    }
    p(id, s('compressor/enabled'), { label: 'Compressor' });
    if (B.getBool(id, s('compressor/enabled'))) {
      p(id, s('compressor/threshold'), { label: 'Threshold dB', step: 0.5 });
      p(id, s('compressor/ratio'), { label: 'Ratio', step: 0.1 });
      p(id, s('compressor/attack'), { label: 'Attack ms', factor: 1000, step: 1 });
      p(id, s('compressor/release'), { label: 'Release ms', factor: 1000, step: 10 });
      p(id, s('compressor/makeup'), { label: 'Make-up dB', step: 0.5 });
    }
    if (track && ui.hasFeature('ducking') && roleOf(engine.runtime.evaluator, id) !== 'Dialogue') {
      b.Section('duck', {
        title: 'Ducking',
        children: () => {
          p(id, 'duck/enabled', { label: 'Duck this track' });
          if (!B.getBool(id, 'duck/enabled')) {
            return;
          }
          duckAmount(
            b,
            B.getFloat(id, 'duck/amount'),
            Math.max(0, ...B.getChildren(id).map((c) => engine.runtime.ducking().get(c)?.depth ?? 0)),
            (v) => B.setFloat(id, 'duck/amount', v),
          );
          p(id, 'duck/attack', { label: 'Fades down in', step: 0.01 });
          p(id, 'duck/hold', { label: 'Waits', step: 0.01 });
          p(id, 'duck/release', { label: 'Comes back in', step: 0.01 });
          p(id, 'duck/lookahead', { label: 'Starts early', step: 0.01 });
          p(id, 'duck/threshold', { label: 'Ignores under dB', step: 1 });
        },
      });
    }
  };
  const { section, kind } = inspectorKit(sdk);

  ui.registerComponent('nle.sound.tone', (c) => {
    const id = c.payload!.id as Id;
    if (B.isValid(id)) {
      tone(c.builder, (i, k, o) => propertyControl(sdk, c.builder, i, k, o), id, true);
    }
  });
  section(
    'sound',
    (id) => E.mediaOf(id) !== null,
    (b, id, p) => {
      const m = E.mediaOf(id)!;
      b.Section('sound', {
        title: 'Sound',
        collapsed: kind(id) !== 'audio',
        children: () => {
          // Files with one soundtrack have nothing to choose.
          if (kind(id) === 'audio') {
            const uri = B.getString(id, 'audio/fileURI');
            const l = engine.runtime.sounds(uri);
            if (!l && uri && !uri.startsWith('offline:')) {
              void engine.runtime.probe(uri).then(
                (i) => {
                  if ((i.sounds?.length ?? 0) > 1) {
                    engine.store.emit('state');
                  }
                },
                () => {},
              );
            }
            if (l && l.length > 1) {
              b.Select('soundtrack', {
                inputLabel: 'Soundtrack',
                value: String(Math.max(0, B.getInt(id, 'audio/trackIndex'))),
                values: l.map((t) => ({
                  id: String(t.trackIndex),
                  label: [
                    t.trackIndex + 1,
                    t.trackName,
                    t.language !== 'und' ? t.language : '',
                    t.channels === 1 ? 'mono' : t.channels === 2 ? 'stereo' : `${t.channels} channels`,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                })),
                setValue: (v) => B.setInt(id, 'audio/trackIndex', Number(v)),
              });
            }
          }
          tone(b, p, m, false);
        },
      });
    },
  );
  section(
    'ducking',
    (id) => E.heard(id).length > 0,
    (b, id) =>
      b.Section('ducking', {
        title: 'Ducking',
        children: () => {
          const clip = E.heard(id)[0]!;
          const now = E.ducking(clip);
          if (!now) {
            return;
          }
          const page = E.page()!;
          const off = !B.getBool(page, 'duck/enabled');
          const curve = engine.runtime.ducking().get(clip);
          const mode = off ? 'Off' : now.mode;
          const name = B.getName(now.track) || 'its track';
          const to = (m: 'Duck' | 'Lead' | 'Off'): void => {
            if (m === 'Off' && off) {
              return;
            }
            E.duck([id], { mode: m });
          };
          b.Checkbox('duck', {
            inputLabel: 'Duck this clip',
            value: mode === 'Duck',
            setValue: (v) => to(v ? 'Duck' : 'Off'),
          });
          if (mode === 'Duck') {
            duckAmount(b, now.amount, curve?.depth ?? 0, (v) => E.duck([id], { amount: v }));
          }
          b.Checkbox('lead', {
            inputLabel: 'Duck others under it',
            value: mode === 'Lead',
            setValue: (v) => to(v ? 'Lead' : 'Off'),
          });
          if (mode === 'Duck' && !curve) {
            b.Text('why', {
              content:
                'Nothing plays over it that others make room for. Name a track Dialogue, or turn on “Duck others under it” on the clip that should be heard.',
            });
          }
          if (mode === 'Lead') {
            b.Text('leads', {
              content:
                B.getEnum(E.mediaOf(clip)!, 'duck/mode') === 'Auto'
                  ? `On because ${name} is dialogue. Other sound dips as this gets louder and comes back in the gaps.`
                  : 'Other sound dips as this gets louder and comes back in the gaps.',
            });
          }
        },
      }),
  );
}
