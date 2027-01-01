/** Recording a voice while the film plays. */
import { reactive } from 'vue';
import type { Mixframe } from '../../editor/sdk';

export type VoicePhase = 'idle' | 'counting' | 'recording' | 'saving';
export class Voiceover {
  readonly state = reactive({
    phase: 'idle' as VoicePhase,
    open: false,
    level: 0,
    clipped: false,
    count: 0,
    seconds: 0,
    devices: [] as { id: string; label: string }[],
    device: '',
    hear: true,
    error: '',
  });

  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private recorder: MediaRecorder | null = null;
  private frame = 0;
  private cancel = false;
  private last: number | null = null;
  constructor(private readonly sdk: Mixframe) {}
  static get possible(): boolean {
    return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
  }

  /** Ask for the microphone and show its level. */
  async listen(device = this.state.device): Promise<void> {
    this.close();
    this.state.error = '';
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(device ? { deviceId: { exact: device } } : {}),
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (e) {
      const name = (e as Error).name;
      this.state.error =
        name === 'NotAllowedError'
          ? 'This page may not use the microphone. Allow it in the browser and try again.'
          : name === 'NotFoundError'
            ? 'No microphone was found.'
            : (e as Error).message;
      throw e;
    }
    this.state.device = this.stream.getAudioTracks()[0]?.getSettings().deviceId ?? device;
    this.state.open = true;
    this.state.devices = (await navigator.mediaDevices.enumerateDevices())
      .filter((d) => d.kind === 'audioinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
    const c = (this.context = new AudioContext());
    const a = c.createAnalyser();
    const data = new Float32Array(1024);
    a.fftSize = 1024;
    c.createMediaStreamSource(this.stream).connect(a);
    const look = (): void => {
      if (this.context !== c) {
        return;
      }
      a.getFloatTimeDomainData(data);
      let top = 0;
      for (const v of data) {
        top = Math.max(top, Math.abs(v));
      }
      this.state.level = Math.max(top, this.state.level * 0.88);
      if (top > 0.985) {
        this.state.clipped = true;
      }
      this.frame = requestAnimationFrame(look);
    };
    look();
  }

  /** Three, two, one, and the film plays while the voice is kept. */
  async start(count = 3): Promise<void> {
    if (this.state.phase !== 'idle') {
      return;
    }
    if (!this.stream) {
      await this.listen();
    }
    const { sdk, state } = this;
    const page = sdk.edits.page();
    const { block: B, runtime } = sdk.engine;
    if (page === null) {
      return;
    }
    this.cancel = false;
    state.clipped = false;
    state.seconds = 0;
    state.phase = 'counting';
    for (let n = count; n > 0 && !this.cancel; n--) {
      state.count = n;
      await new Promise((r) => setTimeout(r, 800));
    }
    if (this.cancel) {
      state.phase = 'idle';
      return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) =>
      MediaRecorder.isTypeSupported(t),
    );
    const recorder = (this.recorder = new MediaRecorder(this.stream!, {
      ...(type ? { mimeType: type } : {}),
      audioBitsPerSecond: 160000,
    }));
    const parts: Blob[] = [];
    const from = sdk.edits.now();
    const volume = state.hear ? null : 0;
    recorder.ondataavailable = (e) => {
      if (e.data.size) {
        parts.push(e.data);
      }
    };
    const done = new Promise<void>((r) => {
      recorder.onstop = () => r();
    });
    const begun = new Promise<number>((r) => {
      recorder.onstart = () => r(performance.now());
    });
    recorder.start(250);
    const at = await begun;
    state.phase = 'recording';
    if (volume !== null) {
      runtime.setVolume(0);
    }
    // Whatever time playback takes to begin is time the voice was already running.
    let early = 0;
    if (from < B.getDuration(page) - 0.05) {
      B.setPlaying(page, true);
      for (let i = 0; i < 100 && sdk.edits.now() <= from + 1e-3; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      early = Math.max(0, (performance.now() - at) / 1000 - (sdk.edits.now() - from));
    }
    const tick = setInterval(() => {
      state.seconds = (performance.now() - at) / 1000 - early;
    }, 100);
    await done;
    clearInterval(tick);
    B.setPlaying(page, false);
    if (volume !== null) {
      runtime.setVolume(1);
    }
    state.phase = 'saving';
    try {
      if (this.cancel) {
        return;
      }
      const mime = recorder.mimeType.split(';')[0]!;
      const file = new File(
        [new Blob(parts, { type: mime })],
        `Voiceover ${new Date().toTimeString().slice(0, 8).replace(/:/g, '.')}.${mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm'}`,
        { type: mime },
      );
      this.last = await this.keep(file, from, early);
    } finally {
      state.phase = 'idle';
      this.recorder = null;
    }
  }

  /** Put a take on the voiceover track. */
  private async keep(file: File, from: number, early: number): Promise<number> {
    const { sdk } = this;
    const { block: B, editor, asset } = sdk.engine;
    const E = sdk.edits;
    const d = await sdk.actions.run<{ id: string; meta?: Record<string, string> }>(
      'uploadFile',
      file,
      () => {},
      { sourceId: 'ly.img.audio.upload' },
    );
    const uri = d.meta!.uri!;
    const total = Number(d.meta!.duration) || (await sdk.engine.runtime.probe(uri)).duration;
    if (asset.findAllSources().includes('ly.img.audio.upload')) {
      asset.addAssetToSource('ly.img.audio.upload', d as never);
    }
    editor.addUndoStep();
    const id = B.create('audio', true);
    const length = Math.max(0.1, total - early);
    const root = E.root()!;
    B.setString(id, 'audio/fileURI', uri);
    B.setDouble(id, 'audio/totalDuration', total);
    B.setTrimOffset(id, early);
    B.setTrimLength(id, length);
    B.setDuration(id, length);
    B.setName(id, file.name.replace(/\.\w+$/, ''));
    let track = B.getChildren(root).find(
      (t) =>
        B.getType(t).endsWith('/track') && B.getName(t) === 'Voiceover' && E.free(t, from, from + length, -1),
    );
    if (track === undefined) {
      track = E.newTrack();
      B.setName(track, 'Voiceover');
      B.setEnum(track, 'track/role', 'Dialogue');
    }
    B.appendChild(track, id);
    E.startAt(id, from);
    editor.addUndoStep();
    sdk.engine.store.select([id]);
    return id;
  }

  stop(): void {
    if (this.state.phase === 'counting') {
      this.cancel = true;
    } else if (this.recorder?.state === 'recording') {
      this.recorder.stop();
    }
  }

  /** Throw the take away, running or just made. */
  discard(): void {
    this.cancel = this.state.phase !== 'idle';
    this.stop();
    const { block: B, editor } = this.sdk.engine;
    if (this.state.phase === 'idle' && this.last !== null && B.isValid(this.last)) {
      const at = this.sdk.engine.runtime.evaluator.start(this.last);
      B.destroy(this.last);
      this.sdk.edits.tidy();
      editor.addUndoStep();
      this.last = null;
      B.setPlaybackTime(this.sdk.edits.page()!, at);
    }
  }

  get hasTake(): boolean {
    return this.last !== null && this.sdk.engine.block.isValid(this.last);
  }

  close(): void {
    cancelAnimationFrame(this.frame);
    if (this.state.phase !== 'idle') {
      this.cancel = true;
      this.stop();
    }
    for (const t of this.stream?.getTracks() ?? []) {
      t.stop();
    }
    this.stream = null;
    void this.context?.close();
    this.context = null;
    this.state.open = false;
    this.state.level = 0;
  }
}
