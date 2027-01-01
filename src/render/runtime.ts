/** Playback, stills, exports and media probing, on top of the media engine. */
import { drawWatermark } from './watermark';
import { readWatermark } from '../scene/watermark';
import { patient } from '../media/video/patient-decoder';
import { createProject, type Project } from '@miraiclip/core';
import {
  Compositor,
  MediaManager,
  compositionEnd,
  computeWaveformPeaks,
  createMediabunnySink,
  createPreviewController,
  createVideoSupport,
  createWebCodecsDecoderFactory,
  exportComposition,
  hasHardwareVideoEncoder,
  isSoftwareWebGL,
  openMediabunnyAudio,
  probeCompositionAudio,
  type PreviewController,
} from '@miraiclip/renderer';
import {
  ALL_FORMATS,
  CanvasSink,
  EncodedPacketSink,
  Input,
  canEncodeAudio,
  getFirstEncodableVideoCodec,
  type StreamTargetChunk,
} from 'mediabunny';
import { LARGE, scratch, type Scratch } from '../media/scratch-file';
import { EngineError, NotSupportedError } from '../core/errors';
import { Evaluator } from '../scene/document/evaluator';
import { reach, sourceOf } from '../media/file';
import { type DuckCurve, duckingOf, RATE } from '../scene/sound/ducking';
import { readWave, type Wave, type WaveOptions } from '../media/audio/waveform';
import { type Peak, PeakWatch } from './audio/peaks';
import { type Loudness, LoudnessMeter } from '../media/audio/loudness';
import { mixSound } from './audio/mix';
import { createSoundOutput } from './audio/output';
import type { Store } from '../scene/document/store';
import type { DesignBlockId, SceneState, Unsubscribe } from '../scene/document/types';
import type { BlockBackend } from './backend';
import { blockOfClip, compile, frameRate, us } from './compile';
import { inBackground } from './audio/background-decoder';
import { keepUp } from '../media/audio/read-ahead';
import { splitTrack, trackSrc, withRunUp, withTracks } from '../scene/sound/soundtracks';
import { withVoices } from './audio/voice';
import { breathe, encodeSound, gifWriter } from './files';
import { EARLY, openVideo } from '../media/video/demux';
import { lightSrc, soundSideOf } from '../media/video/light-copies';
import { TextMeasurer, loadFonts } from './text';
import { bytesOf, readTimecode } from '../media/timecode-track';
import type {
  AudioTrackInfo,
  ExportRange,
  ExportAudioOptions,
  ExportImageOptions,
  ExportVideoOptions,
  MediaDetails,
  MediaInfo,
  MediaRuntime,
  MediaState,
  WatermarkSetting,
} from '../scene/runtime';

type Id = DesignBlockId;
const RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 120000 / 1001, 120];
/** Measured rates wobble; films don't. */
const standard = (fps: number): number =>
  RATES.map((r) => [Math.abs(r - fps), r] as const)
    .filter(([d, r]) => d < r * 0.004)
    .sort((a, b) => a[0] - b[0])[0]?.[1] ?? Math.round(fps * 1000) / 1000;

let offscreen: boolean | null = null;
/** A canvas nobody sees that can be drawn on with WebGL. Some browsers only allow that on one that belongs to the page. */
function drawingCanvas(width: number, height: number): OffscreenCanvas {
  offscreen ??= typeof OffscreenCanvas !== 'undefined' && !!new OffscreenCanvas(1, 1).getContext('webgl2');
  if (offscreen) {
    return new OffscreenCanvas(width, height);
  }
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return Object.assign(c, {
    convertToBlob: (o: { type?: string; quality?: number } = {}) =>
      new Promise<Blob>((ok, no) =>
        c.toBlob(
          (b) => (b ? ok(b) : no(new EngineError('The picture could not be saved'))),
          o.type,
          o.quality,
        ),
      ),
  }) as unknown as OffscreenCanvas;
}
const openPlain = withRunUp(withTracks(openMediabunnyAudio));
const openAudio = withVoices(openPlain);
const openAside = withVoices(inBackground(openPlain));
const openHeard = keepUp(openAside);
const openLive: typeof openHeard = (id, src) =>
  openHeard(id, typeof src === 'string' ? soundSideOf(src) : src);
export class Runtime implements MediaRuntime {
  readonly evaluator: Evaluator;
  /** Goes over every finished picture and film. A function is asked each time. */
  watermark: WatermarkSetting = null;
  private readonly measurer: TextMeasurer;
  private project: Project | null = null;
  private preview: PreviewController | null = null;
  private backend: BlockBackend | null = null;
  private backendModule: Promise<typeof import('./backend')> | null = null;
  private page: Id | null = null;
  private errors = new Map<Id, string>();
  private mediaListeners = new Set<(id: Id) => void>();
  private infos = new Map<string, Promise<MediaInfo>>();
  private peaks = new Map<string, Promise<Float32Array>>();
  private wasPlaying = false;
  private off: Unsubscribe[] = [];
  private busy = 0;

  constructor(
    private readonly store: Store,
    private readonly resolve: (uri: string) => string,
  ) {
    this.measurer = new TextMeasurer(() => this.evaluator);
    this.evaluator = new Evaluator(
      () => store.state,
      this.measurer.measure,
      () => store.version,
    );
    this.off.push(store.on('change', () => this.sync()));
  }

  // --- preview ---
  /** Lighter copies for playback, by the address of the original. Exports always read the original. */
  readonly proxies = new Map<string, string>();
  setProxy(uri: string, proxy: string): void {
    this.proxies.set(uri, proxy);
    this.sync();
  }

  /** Off shows the originals. */
  get usesProxies(): boolean {
    return this.light;
  }

  set usesProxies(on: boolean) {
    if (on === this.light) {
      return;
    }
    this.light = on;
    this.sync();
    this.store.emit('state');
  }

  private light = true;
  /** What to show a film from: its lighter copy, when there is one. */
  private shownFrom(uri: string): string {
    return (this.light && this.proxies.get(uri)) || uri;
  }

  /** Draw a page live on a canvas. `size` is the canvas's CSS size. */
  attach(canvas: HTMLCanvasElement, size: { width: number; height: number }): void {
    this.shown = size.width;
    this.ensure().attach(canvas, size);
    this.rescale();
  }

  resize(width: number, height: number): void {
    this.shown = width;
    this.preview?.resize(width, height);
    this.rescale();
  }

  /** Width of the preview in pixels, which decides the size of file to play. */
  private shown = 0;
  private rescale(): void {
    if (this.store.all().some((b) => (b.props['fill/video/sourceSet'] as unknown[] | undefined)?.length)) {
      this.sync();
    }
  }

  detach(): void {
    this.preview?.detach();
  }

  showPage(page: Id | null): void {
    if (page !== this.page) {
      this.page = page;
      this.sync();
      if (page !== null) {
        this.seek(page, this.store.time.get(page) ?? 0);
      }
    }
  }

  get lastError(): string | null {
    return this.preview?.getState().lastError ?? null;
  }

  private frames = new Set<(canvas: HTMLCanvasElement | OffscreenCanvas) => void>();
  /** Get the preview's canvas right after every drawn frame, while its pixels can be read. */
  paint(uri: string, canvas: HTMLCanvasElement | OffscreenCanvas | null): void {
    this.backend?.paint(uri, canvas);
  }

  keepPicture(uri: string, picture: ImageBitmap | null): void {
    this.backend?.keepPicture(uri, picture);
  }

  watchFrames(fn: (canvas: HTMLCanvasElement | OffscreenCanvas) => void): Unsubscribe {
    this.frames.add(fn);
    this.redraw();
    return () => void this.frames.delete(fn);
  }

  /** Draw the current frame again. */
  redraw(): void {
    if (this.backend) {
      this.backend.dirty = true;
    }
  }

  setLoop(loop: boolean): void {
    this.ensure().setLoop(loop);
  }

  get looping(): boolean {
    return this.preview?.getState().loop ?? false;
  }

  /** Playback speed. Negative plays backwards, without sound. */
  setRate(rate: number): void {
    this.ensure().setRate(rate);
  }

  get rate(): number {
    return this.preview?.getState().rate ?? 1;
  }

  setVolume(volume: number): void {
    this.ensure().setVolume(volume);
  }

  private module(): Promise<typeof import('./backend')> {
    return (this.backendModule ??= import('./backend'));
  }

  private ensure(): PreviewController {
    if (this.preview) {
      return this.preview;
    }
    const project = (this.project = createProject(this.document()));
    const pending = this.module();
    const factories = {
      'nle-root': ((clip: never, context: never) =>
        this.loaded!.BlockBackend.factories['nle-root']!(clip, context)) as never,
    };
    this.preview = createPreviewController(project, {
      createBackend: async ({ canvas, width, height }) => {
        this.loaded = await pending;
        await this.fonts(this.store.state);
        const backend = await this.loaded.BlockBackend.create({
          canvas: canvas as HTMLCanvasElement,
          width,
          height,
          evaluator: this.evaluator,
          page: () => this.page,
          beyond: () => this.beyond(),
          solo: () => this.soloView(),
          resolve: this.resolve,
          onImageError: (uri) => this.failImage(uri),
        });
        backend.watch((c) => {
          for (const fn of this.frames) {
            fn(c);
          }
        });
        return (this.backend = backend);
      },
      createAudioOutput: (gain) =>
        (this.sound = createSoundOutput(
          gain,
          () => this.evaluator,
          () => {
            const p = this.preview;
            if (p?.getState().playing) {
              p.seek(this.project!.getState().playheadUs);
            }
          },
        )),
      media: { openAudio: openLive, openDemuxer: openVideo },
      player: { factories, memory: { maxActivePipelines: 8 } },
      onError: (error, clip) => this.fail(blockOfClip(clip), error.message),
    });
    this.off.push(
      this.preview.subscribe(() => {
        const { playing } = this.preview!.getState();
        if (playing !== this.wasPlaying) {
          this.wasPlaying = playing;
          if (!playing) {
            this.settle();
          }
          this.store.emit('state');
        }
      }),
      project.events.on('playhead', ({ positionUs }) => {
        if (this.solo) {
          this.soloAt(positionUs / 1e6);
          return;
        }
        if (this.page === null || (!this.wasPlaying && !this.preview!.getState().playing)) {
          return;
        }
        this.store.time.set(this.page, positionUs / 1e6);
        this.store.emit('time', this.page);
      }),
    );
    return this.preview;
  }

  private loaded: typeof import('./backend') | null = null;
  private document(): ReturnType<typeof compile> {
    const page = this.page !== null && this.store.has(this.page) ? this.page : null;
    if (page === null) {
      return {
        schemaVersion: 1,
        settings: { width: 1920, height: 1080, fps: 30 },
        assets: {},
        tracks: {},
        trackOrder: [],
        clips: {},
        transitions: {},
      };
    }
    return compile(
      this.evaluator,
      page,
      (uri) => {
        const from = this.shownFrom(uri);
        return from === uri ? this.resolve(uri) : lightSrc(this.resolve(from), this.resolve(uri));
      },
      this.solo ? new Map() : this.ducking(),
      {
        ...(this.shown
          ? {
              scale:
                (this.shown * Math.min(2, globalThis.devicePixelRatio || 1)) /
                Math.max(1, this.evaluator.raw<number>(page, 'width')),
            }
          : {}),
        solo: this.soloView(),
      },
    );
  }

  // --- one block on its own ---
  private solo: { id: Id; time: number } | null = null;
  private soloSet: { state: SceneState; id: Id; set: Set<Id> } | null = null;
  private soloView(): { has(id: Id): boolean; at: number } | null {
    const { state } = this.store;
    if (!this.solo || this.page === null) {
      return null;
    }
    if (this.soloSet?.state !== state || this.soloSet.id !== this.solo.id) {
      const set = new Set<Id>();
      const into = (id: Id): void => {
        set.add(id);
        state.blocks[id]?.children.forEach(into);
      };
      into(this.solo.id);
      for (
        let p = state.blocks[this.solo.id]?.parent ?? null;
        p !== null;
        p = state.blocks[p]?.parent ?? null
      ) {
        set.add(p);
      }
      this.soloSet = { state, id: this.solo.id, set };
    }
    return { has: (id) => this.soloSet!.set.has(id), at: this.store.time.get(this.page) ?? 0 };
  }

  soloing(id: Id): boolean {
    return this.solo !== null && (this.solo.id === id || this.store.state.blocks[this.solo.id]?.fill === id);
  }

  /** Seconds from the start of the block that plays on its own. */
  get soloTime(): number {
    return this.solo ? this.solo.time - this.evaluator.start(this.solo.id) : 0;
  }

  /** Play only this block; the playhead and the rest of the page stay where they are. Null ends it. */
  setSolo(id: Id | null): void {
    if (this.solo?.id === id || (id === null && !this.solo)) {
      return;
    }
    this.preview?.pause();
    const page = id === null ? null : this.evaluator.page(id);
    if (page !== null) {
      this.showPage(page);
    }
    const now = this.page === null ? 0 : (this.store.time.get(this.page) ?? 0);
    this.solo =
      id === null ? null : { id, time: this.evaluator.isActive(id, now) ? now : this.evaluator.start(id) };
    this.sync();
    if (this.page !== null) {
      this.seek(this.page, now);
    }
    this.store.emit('state');
  }

  soloSeek(local: number): void {
    if (!this.solo) {
      return;
    }
    const { id } = this.solo;
    const start = this.evaluator.start(id);
    this.solo.time =
      start +
      Math.min(
        Math.max(0, local),
        Math.max(0, this.evaluator.duration(id) - 1 / frameRate(this.evaluator) / 2),
      );
    if (this.page !== null) {
      this.seek(this.page, 0);
    }
  }

  private soloAt(time: number): void {
    const { solo } = this;
    if (!solo || (!this.wasPlaying && !this.preview!.getState().playing)) {
      return;
    }
    const end = this.evaluator.end(solo.id);
    solo.time = Math.min(time, end);
    if (time >= end - 0.5 / frameRate(this.evaluator)) {
      solo.time = this.evaluator.start(solo.id);
      if (this.preview!.getState().loop) {
        this.preview!.seek(us(solo.time));
      } else {
        this.preview!.pause();
      }
    }
  }

  // --- sound ---
  private sound: ReturnType<typeof createSoundOutput> | null = null;
  private levels = new Map<string, Float32Array | null>();
  private ducks: { state: SceneState; version: number; loaded: number; curves: Map<Id, DuckCurve> } | null =
    null;

  private loadedLevels = 0;
  /** A file's level over time, or null until it has been read. */
  private readonly levelsOf = (uri: string, duration: number): Float32Array | null => {
    if (!uri || splitTrack(uri).uri.startsWith('offline:') || !(duration > 0)) {
      return null;
    }
    const known = this.levels.get(uri);
    if (known !== undefined) {
      return known;
    }
    this.levels.set(uri, null);
    this.audioPeaks(uri, duration, RATE).then(
      (p) => {
        this.levels.set(uri, p);
        this.loadedLevels++;
        this.store.emit('change');
      },
      () => this.levels.set(uri, new Float32Array(0)),
    );
    return null;
  };

  /** How far each clip is turned down to make room, over time. */
  ducking(): Map<Id, DuckCurve> {
    const { state } = this.store;
    const page = this.page;
    if (page === null || !state.blocks[page]) {
      return new Map();
    }
    if (
      this.ducks?.state !== state ||
      this.ducks.version !== this.store.version ||
      this.ducks.loaded !== this.loadedLevels
    ) {
      this.ducks = {
        state,
        version: this.store.version,
        loaded: this.loadedLevels,
        curves: duckingOf(this.evaluator, page, this.levelsOf),
      };
    }
    return this.ducks.curves;
  }

  /** The same, once every file it depends on has been read. */
  async duckingNow(page: Id): Promise<Map<Id, DuckCurve>> {
    return this.duckingFor(this.evaluator, page);
  }

  /** Peak level right now of a track or the page, left and right, 0 to 1 and beyond. */
  soundLevel(id: Id): [number, number] {
    return this.sound?.graph.level(id) ?? [0, 0];
  }

  /** Curves for a frozen document, with every file read first. */
  private async duckingFor(ev: Evaluator, page: Id): Promise<Map<Id, DuckCurve>> {
    const wanted = new Map<string, number>();
    duckingOf(ev, page, (uri, d) => {
      if (uri && d > 0) {
        wanted.set(uri, d);
      }
      return null;
    });
    const read = new Map(
      await Promise.all(
        [...wanted].map(
          async ([uri, d]) =>
            [uri, await this.audioPeaks(uri, d, RATE).catch(() => new Float32Array(0))] as const,
        ),
      ),
    );
    return duckingOf(ev, page, (uri) => read.get(uri) ?? null);
  }

  /** Loudness of the finished mix, or of some clips on their own. */
  async loudness(page: Id, o: ExportRange & { clips?: readonly Id[] } = {}): Promise<Loudness> {
    const state: SceneState = { ...this.store.state, blocks: { ...this.store.state.blocks } };
    const ev: Evaluator = new Evaluator(() => state, this.measurer.measure);
    const document = compile(ev, page, this.resolve, await this.duckingFor(ev, page));
    const range = this.range(document, o);
    const meter = new LoudnessMeter(48000);
    for (let at = range.startUs; at < range.endUs; at += 60e6) {
      const b = await mixSound({
        document,
        evaluator: ev,
        startUs: at,
        endUs: Math.min(range.endUs, at + 60e6),
        openAudio,
        signal: o.abortSignal,
        only: o.clips && ((id) => o.clips!.includes(id)),
      });
      meter.push([b.getChannelData(0), b.getChannelData(1)]);
    }
    return meter.result();
  }

  private watch: PeakWatch | null = null;
  private peakRun: AbortController | null = null;
  /** Where the mix or a track goes over full scale, from the last check. */
  get overs(): readonly Peak[] {
    return this.watch?.list ?? [];
  }

  /** Look for places that are too loud. A newer call replaces one that is still running; null means it was replaced. */
  async findPeaks(page: Id, near = 0): Promise<readonly Peak[] | null> {
    this.peakRun?.abort();
    const run = (this.peakRun = new AbortController());
    const state: SceneState = { ...this.store.state, blocks: { ...this.store.state.blocks } };
    const ev: Evaluator = new Evaluator(() => state, this.measurer.measure);
    try {
      const document = compile(ev, page, this.resolve, await this.duckingFor(ev, page));
      return await (this.watch ??= new PeakWatch(openAside)).run(document, ev, page, ev.duration(page), {
        signal: run.signal,
        near,
        rest: async () => {
          for (let i = 0; i < 20 && this.preview?.getState().playing && !run.signal.aborted; i++) {
            await new Promise((r) => setTimeout(r, 250));
          }
        },
      });
    } catch (e) {
      if (run.signal.aborted) {
        return null;
      }
      throw e;
    }
  }

  private footage = '';
  private sync(): void {
    if (this.solo && !(this.store.has(this.solo.id) && this.evaluator.page(this.solo.id) === this.page)) {
      this.solo = null;
      this.preview?.pause();
    }
    for (const id of this.errors.keys()) {
      if (!this.store.has(id)) {
        this.errors.delete(id);
      }
    }
    if (!this.project) {
      return;
    }
    const document = this.document();
    this.project.replaceDocument(document, { history: 'clear' });
    // The engine shares decoders out only when it moves. An edit while it stands still can leave two clips pulling at one, and the old picture showing.
    const footage = Object.values(document.clips)
      .flatMap((c) =>
        c.kind === 'video'
          ? [
              `${c.id} ${c.startUs} ${c.durationUs} ${(c as { assetId?: string }).assetId} ${(c as { trimStartUs?: number }).trimStartUs} ${(c as { speed?: number }).speed}`,
            ]
          : [],
      )
      .join('|');
    if (footage !== this.footage) {
      this.footage = footage;
      if (this.page !== null && this.preview && !this.preview.getState().playing) {
        this.preview.seek(this.project.getState().playheadUs);
      }
    }
    this.sound?.graph.sync();
    // With nothing left there is nothing to play.
    if (
      this.page !== null &&
      this.preview?.getState().playing &&
      !(this.store.has(this.page) && this.evaluator.duration(this.page) > 0)
    ) {
      this.preview.pause();
      this.store.time.set(this.page, 0);
    }
    this.park();
    if (this.backend) {
      this.backend.dirty = true;
    }
    void this.fonts(this.store.state);
  }

  private async fonts(state: SceneState): Promise<void> {
    if (!(await loadFonts(state, this.resolve))) {
      return;
    }
    this.measurer.clear();
    this.loaded?.fontsChanged();
    if (this.backend) {
      this.backend.dirty = true;
    }
    this.store.emit('change');
  }

  seek(page: Id, time: number): void {
    if (this.solo && page === this.page) {
      this.preview?.seek(us(this.solo.time));
      if (this.backend) {
        this.backend.dirty = true;
      }
      return;
    }
    if (page === this.page) {
      this.preview?.seek(us(this.frameOf(page, time)));
    }
    if (this.backend) {
      this.backend.dirty = true;
    }
  }

  /** The end of the film shows its last frame, as there is none after it. */
  private frameOf(page: Id, time: number): number {
    const end = this.evaluator.duration(page);
    const frame = 1 / frameRate(this.evaluator);
    return time > end - frame / 2 ? Math.max(0, end - frame / 2) : time;
  }

  private beyond(): boolean {
    if (this.solo) {
      return false;
    }
    const p = this.page;
    return (
      p !== null &&
      this.store.has(p) &&
      !this.wasPlaying &&
      (this.store.time.get(p) ?? 0) > this.evaluator.duration(p) + 1 / frameRate(this.evaluator)
    );
  }

  /** Playback stops on a frame, and that frame is the one that shows: the engine itself runs on for a moment. */
  private settle(): void {
    const p = this.page;
    if (p === null || !this.store.has(p)) {
      return;
    }
    if (this.solo) {
      this.seek(p, 0);
      return;
    }
    const fps = frameRate(this.evaluator);
    const end = this.evaluator.duration(p);
    const time = this.store.time.get(p) ?? 0;
    const on = time >= end - 0.5 / fps ? Math.min(time, end) : Math.floor(time * fps + 1e-4) / fps;
    this.store.time.set(p, on);
    this.seek(p, on);
    this.store.emit('time', p);
  }

  /** Standing still, the picture is the one at the playhead, whatever became of the film. */
  private park(): void {
    const p = this.page;
    if (p === null || !this.project || !this.store.has(p) || this.preview?.getState().playing) {
      return;
    }
    const time = this.solo?.time ?? this.store.time.get(p) ?? 0;
    if (Math.abs(this.project.getState().playheadUs - us(this.frameOf(p, time))) > 1) {
      this.seek(p, time);
    }
  }

  setPlaying(page: Id, playing: boolean): void {
    if (this.soloing(page)) {
      page = this.page!;
    }
    if (page !== this.page) {
      this.setSolo(null);
      this.showPage(page);
    }
    const preview = this.ensure();
    this.sync();
    if (playing) {
      preview.play();
    } else {
      preview.pause();
    }
  }

  isPlaying(page: Id): boolean {
    return (page === this.page || this.soloing(page)) && (this.preview?.getState().playing ?? false);
  }

  // --- media state ---
  /** Whether a clip stands in for a file nobody has found yet. */
  offline(id: Id, state: SceneState = this.store.state): boolean {
    const b = state.blocks[id];
    const f = b && b.fill !== null ? state.blocks[b.fill] : undefined;
    return [
      b?.props['audio/fileURI'],
      f?.props['fill/video/fileURI'],
      f?.props['fill/image/imageFileURI'],
    ].some((u) => typeof u === 'string' && u.startsWith('offline:'));
  }

  private fail(id: Id, message: string): void {
    if (this.errors.get(id) === message) {
      return;
    }
    this.errors.set(id, message);
    for (const fn of this.mediaListeners) {
      fn(id);
    }
    this.store.emit('state');
  }

  private failImage(uri: string): void {
    for (const b of this.store.all()) {
      if (b.fill !== null && this.store.state.blocks[b.fill]?.props['fill/image/imageFileURI'] === uri) {
        this.fail(b.id, 'The image could not be loaded');
      } else if (
        b.effects.some((e) => this.store.state.blocks[e]?.props['effect/color/lut/fileURI'] === uri)
      ) {
        this.fail(b.id, 'The LUT could not be loaded');
      } else if (
        b.effects.some((e) => {
          const x = this.store.state.blocks[e];
          return x?.type.startsWith('effect/shader-') && Object.values(x.props).includes(uri);
        })
      ) {
        this.fail(b.id, 'A picture its shader uses could not be loaded');
      }
    }
  }

  mediaState(id: Id): MediaState {
    if (this.offline(id)) {
      return { type: 'Error', error: 'This file is offline. Locate it under Project, Manage media' };
    }
    const error = this.errors.get(id);
    return error ? { type: 'Error', error } : { type: 'Ready' };
  }

  onMediaState(fn: (id: Id) => void): Unsubscribe {
    this.mediaListeners.add(fn);
    return () => void this.mediaListeners.delete(fn);
  }

  // --- reading media ---
  private async open(uri: string): Promise<Input> {
    if (uri.startsWith('offline:')) {
      throw new EngineError('This file is offline');
    }
    const src = this.resolve(uri);
    return new Input({
      formats: ALL_FORMATS,
      source: sourceOf(await reach(new URL(src, globalThis.location?.href).href)),
    });
  }

  /** What this browser can play and make. Worth checking before offering the editor to someone. */
  async capabilities(): Promise<{
    webgl: boolean;
    playsVideo: boolean;
    playsH264: boolean;
    makesMp4: boolean;
    makesWebm: boolean;
    records: boolean;
  }> {
    const decoder = typeof VideoDecoder !== 'undefined';
    const makes = async (c: ('avc' | 'vp9' | 'vp8')[]): Promise<boolean> =>
      typeof VideoEncoder !== 'undefined' &&
      (await getFirstEncodableVideoCodec(c, { width: 1920, height: 1080, bitrate: 8e6 })) !== null;
    return {
      webgl: typeof OffscreenCanvas !== 'undefined' && !!drawingCanvas(1, 1).getContext('webgl2'),
      playsVideo: decoder,
      playsH264:
        decoder &&
        !!(
          await VideoDecoder.isConfigSupported({
            codec: 'avc1.4d0028',
            codedWidth: 1920,
            codedHeight: 1080,
          }).catch(() => null)
        )?.supported,
      makesMp4: await makes(['avc']),
      makesWebm: await makes(['vp9', 'vp8']),
      records: typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia,
    };
  }

  private readonly heard = new Map<string, AudioTrackInfo[]>();
  /** The soundtracks of a file that has been read, or null. */
  sounds(uri: string): AudioTrackInfo[] | null {
    return this.heard.get(uri) ?? null;
  }

  probe(uri: string): Promise<MediaInfo> {
    let info = this.infos.get(uri);
    if (!info) {
      info = (async () => {
        const input = await this.open(uri);
        try {
          const [video, audio, duration] = await Promise.all([
            input.getPrimaryVideoTrack(),
            input.getPrimaryAudioTrack(),
            input.computeDuration(),
          ]);
          if (!video && !audio) {
            throw new Error('no audio or video found');
          }
          const sounds = audio
            ? await Promise.all(
                (await input.getAudioTracks()).map(async (t, trackIndex): Promise<AudioTrackInfo> => {
                  const length = await t.computeDuration();
                  const packets = video
                    ? ((await t.computePacketStats(200).catch(() => null))?.averagePacketRate ?? 0)
                    : 0;
                  return {
                    audioCodec: (await t.getCodecParameterString()) ?? t.codec ?? '',
                    channels: t.numberOfChannels,
                    sampleRate: t.sampleRate,
                    audioDuration: length,
                    numAudioPackets: Math.round(packets * length),
                    numAudioFrames: Math.round(length * t.sampleRate),
                    trackName: t.name ?? '',
                    trackIndex,
                    language: t.languageCode,
                  };
                }),
              )
            : [];
          this.heard.set(uri, sounds);
          return {
            sounds,
            duration,
            width: video ? await video.getDisplayWidth() : 0,
            height: video ? await video.getDisplayHeight() : 0,
            hasAudio: !!audio,
          };
        } catch (e) {
          throw new EngineError(`Could not read this media file: ${(e as Error).message}`);
        } finally {
          input.dispose();
        }
      })();
      this.infos.set(uri, info);
      info.catch(() => this.infos.delete(uri));
    }
    return info;
  }

  /** `probe`, plus frame rate, channels and the timecode and reel the camera wrote. `from` is the file itself, when it is at hand. */
  async describe(uri: string, from?: Blob): Promise<MediaDetails> {
    const info = await this.probe(uri);
    const input = await this.open(uri);
    try {
      const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
      const src = this.resolve(uri);
      const size = from?.size ?? (await input.source.getSizeOrNull().catch(() => null));
      const [stats, code] = await Promise.all([
        video?.computePacketStats(60),
        video
          ? readTimecode(bytesOf(from ?? new URL(src, globalThis.location?.href).href)).catch(() => null)
          : null,
      ]);
      return {
        duration: info.duration,
        ...(video ? { width: info.width, height: info.height } : {}),
        ...(size ? { size } : {}),
        videoCodec: video?.codec ?? '',
        audioCodec: audio?.codec ?? '',
        hasAudio: info.hasAudio,
        channels: audio ? audio.numberOfChannels : 0,
        ...(audio ? { sampleRate: audio.sampleRate } : {}),
        ...(code
          ? { fps: code.fps, start: code.start, ...(code.reel ? { reel: code.reel } : {}) }
          : stats
            ? { fps: standard(stats.averagePacketRate) }
            : {}),
      };
    } finally {
      input.dispose();
    }
  }

  async imageSize(uri: string): Promise<{ width: number; height: number }> {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = this.resolve(uri);
    try {
      await image.decode();
    } catch {
      throw new EngineError('Could not read this image');
    }
    return { width: image.naturalWidth || 512, height: image.naturalHeight || 512 };
  }

  videoThumbnails(
    uri: string,
    height: number,
    from: number,
    to: number,
    count: number,
    onFrame: (index: number, result: ImageData | Error) => void,
  ): () => void {
    let cancelled = false;
    void (async () => {
      const input = await this.open(this.shownFrom(uri));
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track) {
          throw new Error('no video track');
        }
        const sink = new CanvasSink(track, {
          height,
          poolSize: 1,
          fit: 'fill',
          width: Math.max(
            1,
            Math.round((height * (await track.getDisplayWidth())) / (await track.getDisplayHeight())),
          ),
        });
        // Far apart, the nearest complete picture will do. It saves reading everything between that one and the exact place.
        const step = (to - from) / count;
        const packets = step > 2 ? new EncodedPacketSink(track) : null;
        const places = async function* (): AsyncGenerator<number> {
          for (let k = 0; k < count; k++) {
            const t = from + (k + 0.5) * step;
            const key = (await packets?.getKeyPacket(t, { metadataOnly: true }))?.timestamp;
            yield key !== undefined && key >= from && t - key < step / 2 ? key : t;
          }
        };
        let i = 0;
        for await (const wrapped of sink.canvasesAtTimestamps(places())) {
          if (cancelled) {
            break;
          }
          if (wrapped) {
            const c = wrapped.canvas;
            onFrame(
              i,
              (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height),
            );
          }
          i++;
        }
      } catch (e) {
        if (!cancelled) {
          onFrame(0, e as Error);
        }
      } finally {
        input.dispose();
      }
    })();
    return () => {
      cancelled = true;
    };
  }

  /** One frame of a file, scaled to a height. */
  async frameAt(uri: string, time: number, height: number): Promise<ImageData | null> {
    const { duration } = await this.probe(uri);
    for await (const f of this.readFrames(
      uri,
      [Math.min(Math.max(0, time), Math.max(0, duration - 0.02))],
      height,
    )) {
      return f.image;
    }
    return null;
  }

  /** Frames of a file at given times, in order, scaled to a height. */
  async *readFrames(
    uri: string,
    times: readonly number[],
    height: number,
  ): AsyncGenerator<{ index: number; image: ImageData }> {
    const input = await this.open(uri);
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) {
        throw new EngineError('This file has no video');
      }
      const sink = new CanvasSink(track, {
        height,
        poolSize: 1,
        fit: 'fill',
        width: Math.max(
          1,
          Math.round((height * (await track.getDisplayWidth())) / (await track.getDisplayHeight())),
        ),
      });
      let index = 0;
      // Many files begin a frame late. What is asked for before that is their first frame, not nothing.
      const first = await track.getFirstTimestamp();
      for await (const f of sink.canvasesAtTimestamps(times.map((t) => Math.max(first, t + EARLY)))) {
        if (f) {
          yield {
            index,
            image: (f.canvas.getContext('2d') as CanvasRenderingContext2D).getImageData(
              0,
              0,
              f.canvas.width,
              f.canvas.height,
            ),
          };
        }
        index++;
      }
    } finally {
      input.dispose();
    }
  }

  /** The shape of a stretch of sound, left and right, as finely as asked. */
  async wave(uri: string, options: WaveOptions): Promise<Wave> {
    const source = uri.startsWith('offline:') ? null : await openPlain(uri, this.resolve(uri));
    return source
      ? readWave(source, options)
      : { from: options.from ?? 0, perSecond: options.perSecond, channels: [], done: 0 };
  }

  audioPeaks(uri: string, duration: number, bucketsPerSecond: number): Promise<Float32Array> {
    if (splitTrack(uri).uri.startsWith('offline:')) {
      return Promise.resolve(new Float32Array(0));
    }
    const key = `${uri}|${bucketsPerSecond}`;
    let peaks = this.peaks.get(key);
    if (!peaks) {
      peaks = (async () => {
        const { uri: file, index } = splitTrack(uri);
        const source = await openAside(uri, trackSrc(this.resolve(file), index));
        if (!source) {
          return new Float32Array(0);
        }
        try {
          return (
            await computeWaveformPeaks(source, {
              durationUs: us(duration),
              bucketsPerSecond,
              maxBuckets: Infinity,
            })
          ).peaks;
        } finally {
          source.dispose();
        }
      })();
      this.peaks.set(key, peaks);
      peaks.catch(() => this.peaks.delete(key));
    }
    return peaks;
  }

  // --- offline rendering ---
  /** A frozen copy of the document with its own decoders and canvas, so editing can go on meanwhile. */
  private async stage(
    page: Id,
    width: number,
    height: number,
    keepBuffer = false,
    from: SceneState = this.store.state,
    bare = false,
  ) {
    const mark = bare
      ? null
      : readWatermark(typeof this.watermark === 'function' ? await this.watermark() : this.watermark);
    const lost = Object.values(from.blocks).filter(
      (b) => b.parent !== null && b.props.includedInExport !== false && this.offline(b.id, from),
    );
    if (lost.length) {
      throw new EngineError(
        `${lost.length === 1 ? 'One clip is' : `${lost.length} clips are`} offline. Locate the missing files under Project, Manage media, or delete the clips`,
      );
    }
    const { BlockBackend } = (this.loaded = await this.module());
    const state: SceneState = this.forExport({ ...from, blocks: { ...from.blocks } });
    await this.fonts(state);
    const measurer = new TextMeasurer(() => evaluator);
    const evaluator: Evaluator = new Evaluator(() => state, measurer.measure);
    const document = compile(evaluator, page, this.resolve, await this.duckingFor(evaluator, page));
    const project = createProject(document);
    const canvas = drawingCanvas(width, height);
    const manager = new MediaManager({
      openDemuxer: openVideo,
      createDecoder: createWebCodecsDecoderFactory({ maxOutputDimensionPx: 2 * Math.max(width, height) }),
      maxActivePipelines: 12,
    });
    let failure: Error | null = null;
    patient(manager, (e) => {
      failure ??= e;
    });
    const videos = createVideoSupport(project, manager, {
      onError: (error) => {
        failure ??= error;
      },
    });
    const missing: { uri: string; why?: unknown }[] = [];
    const backend = await BlockBackend.create({
      canvas,
      width,
      height,
      evaluator,
      page: () => page,
      resolve: this.resolve,
      keepBuffer,
      onImageError: (uri, why) => missing.push({ uri, why }),
      detail: 2 * Math.max(width, height),
    });
    const compositor = new Compositor(project, backend, {
      factories: { ...BlockBackend.factories, video: videos.factory },
      outputSize: { width, height },
    });
    await backend.whenReady();
    if (mark) {
      backend.cover(await drawWatermark(mark, width, height, this.resolve));
    }
    const check = (): void => {
      if (failure) {
        throw new EngineError(`A video could not be decoded: ${failure.message}`);
      }
      if (missing.length) {
        const [{ uri, why }] = missing as [(typeof missing)[0]];
        throw new EngineError(
          `An image or LUT could not be loaded: ${uri}${why instanceof Error ? `. ${why.message}` : ''}`,
        );
      }
    };
    return {
      canvas,
      document,
      evaluator,
      check,
      render: async (timeUs: number) => {
        await backend.whenBackwards(timeUs / 1e6);
        await videos.renderFrameAt(compositor, timeUs);
        check();
      },
      dispose: () => {
        compositor.destroy();
        backend.destroy();
        videos.dispose();
      },
    };
  }

  /** The document as an export sees it: without what is only there for editing. */
  private forExport(state: SceneState): SceneState {
    const out = Object.values(state.blocks).filter((b) => b.props.includedInExport === false);
    return out.length
      ? {
          ...state,
          blocks: {
            ...state.blocks,
            ...Object.fromEntries(out.map((b) => [b.id, { ...b, props: { ...b.props, visible: false } }])),
          },
        }
      : state;
  }

  private outputSize(
    page: Id,
    o: { targetWidth?: number; targetHeight?: number; snapshot?: SceneState },
    even: boolean,
  ): { width: number; height: number } {
    const { props } = (o.snapshot ?? this.store.state).blocks[page]!;
    const w = (props.width as number | undefined) ?? 1920;
    const h = (props.height as number | undefined) ?? 1080;
    const k =
      o.targetWidth && o.targetHeight
        ? Math.min(o.targetWidth / w, o.targetHeight / h)
        : o.targetWidth
          ? o.targetWidth / w
          : o.targetHeight
            ? o.targetHeight / h
            : 1;
    const round = (v: number): number =>
      even ? Math.max(2, Math.round(v / 2) * 2) : Math.max(1, Math.round(v));
    return { width: round(w * k), height: round(h * k) };
  }

  private range(document: ReturnType<typeof compile>, o: ExportRange): { startUs: number; endUs: number } {
    const end = compositionEnd(document);
    const startUs = us(o.timeOffset ?? 0);
    const endUs = Math.min(end, o.duration !== undefined ? startUs + us(o.duration) : end);
    if (!(endUs > startUs)) {
      throw new EngineError('There is nothing to export');
    }
    return { startUs, endUs };
  }

  async exportImage(page: Id, o: ExportImageOptions): Promise<Blob> {
    const { width, height } = this.outputSize(page, o, false);
    const stage = await this.stage(page, width, height, true, o.snapshot, o.bare);
    try {
      const last = Math.max(0, stage.evaluator.duration(page) - 0.001);
      await stage.render(us(Math.min(o.time ?? this.store.time.get(page) ?? 0, last)));
      let { canvas } = stage;
      if (o.mimeType === 'image/jpeg' && stage.evaluator.still) {
        // JPEG has no transparency, and what shows through a picture is paper, not black.
        canvas = new OffscreenCanvas(width, height);
        const paper = canvas.getContext('2d')!;
        paper.fillStyle = '#fff';
        paper.fillRect(0, 0, width, height);
        paper.drawImage(stage.canvas, 0, 0);
      }
      return await canvas.convertToBlob({
        type: o.mimeType ?? 'image/png',
        quality: o.quality ?? o.jpegQuality ?? o.webpQuality,
      });
    } finally {
      stage.dispose();
    }
  }

  async exportVideo(page: Id, o: ExportVideoOptions): Promise<Blob> {
    const mimeType = o.mimeType ?? 'video/mp4';
    const format = mimeType === 'video/mp4' ? 'mp4' : mimeType === 'video/webm' ? 'webm' : null;
    if (mimeType === 'image/gif') {
      return this.exportGif(page, o);
    }
    if (!format) {
      throw new NotSupportedError(`Exporting ${mimeType}`);
    }
    if (this.busy) {
      throw new EngineError('An export is already running');
    }
    const planned = this.outputSize(page, o, true);
    const codecs =
      format === 'mp4' ? (['avc', 'hevc', 'av1', 'vp9'] as const) : (['vp9', 'av1', 'vp8'] as const);
    if (
      (await getFirstEncodableVideoCodec([...codecs], {
        width: planned.width,
        height: planned.height,
        bitrate: 4e6,
      })) === null
    ) {
      throw new EngineError(
        format === 'mp4' &&
          (await getFirstEncodableVideoCodec(['vp9', 'vp8'], {
            width: planned.width,
            height: planned.height,
            bitrate: 4e6,
          }))
          ? 'This browser can’t make MP4 files at this size. Choose WebM, or another browser'
          : 'This browser can’t make video files. Use a current Chrome, Edge, Safari or Firefox',
      );
    }
    this.busy++;
    const { width, height } = this.outputSize(page, o, true);
    let stage: Awaited<ReturnType<Runtime['stage']>> | null = null;
    let disk: Scratch | null = null;
    let done = false;
    try {
      stage = await this.stage(page, width, height, false, o.snapshot, o.bare);
      const { document } = stage;
      const range = this.range(document, o);
      const hasAudio = await probeCompositionAudio(document, range, openAudio);
      if (
        hasAudio &&
        format === 'mp4' &&
        !(await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: 128000 }))
      ) {
        // Chrome on Linux and Firefox have no AAC encoder of their own.
        (await import('@mediabunny/aac-encoder')).registerAacEncoder();
      }
      // A long film would fill the memory before it is finished, so it goes to the disk.
      const fps = o.framerate ?? frameRate(stage.evaluator);
      const size = ((range.endUs - range.startUs) / 8e6) * (o.videoBitrate ?? width * height * fps * 0.15);
      if (!o.to && size > LARGE) {
        disk = await scratch();
      }
      const target = o.to ?? (disk?.stream as WritableStream<StreamTargetChunk> | undefined);
      const sink = await createMediabunnySink({
        canvas: stage.canvas,
        format,
        ...(target ? { target } : {}),
        quality: o.videoBitrate ? { videoBitrate: o.videoBitrate } : 'high',
        cpuCapture: isSoftwareWebGL(stage.canvas) || !(await hasHardwareVideoEncoder(format, width, height)),
      });
      // Opening the file takes a moment. Without waiting for the first frame to be taken, the second would overtake it.
      let first: Promise<void> | null = null;
      const add = sink.addVideoFrame.bind(sink);
      sink.addVideoFrame = (at, length) => {
        const added = add(at, length);
        first ??= added;
        return added;
      };
      const { render } = stage;
      const bytes = await exportComposition({
        ...range,
        fps,
        sink,
        renderFrame: async (timeUs) => {
          await first;
          await breathe();
          await render(timeUs);
        },
        ...(hasAudio
          ? {
              mixAudioChunk: (context, chunk) =>
                mixSound({
                  document,
                  evaluator: stage!.evaluator,
                  ...chunk,
                  openAudio,
                  signal: context.signal,
                }),
            }
          : {}),
        ...(o.abortSignal ? { signal: o.abortSignal } : {}),
        onProgress: ({ framesDone, totalFrames }) => o.onProgress?.(framesDone, framesDone, totalFrames),
      });
      done = true;
      return disk ? await disk.file(mimeType) : new Blob([bytes as BlobPart], { type: mimeType });
    } finally {
      stage?.dispose();
      this.busy--;
      if (!done) {
        await disk?.drop();
      }
    }
  }

  /** Small and silent, for chat and mail. 480 pixels wide and 12 frames a second unless asked otherwise. */
  private async exportGif(page: Id, o: ExportVideoOptions): Promise<Blob> {
    const full = this.outputSize(page, { snapshot: o.snapshot }, false);
    const { width, height } = this.outputSize(
      page,
      o.targetWidth || o.targetHeight ? o : { snapshot: o.snapshot, targetWidth: Math.min(480, full.width) },
      false,
    );
    if (width * height > 1920 * 1080) {
      throw new EngineError('That is too large for a GIF. Choose a smaller size');
    }
    const stage = await this.stage(page, width, height, true, o.snapshot, o.bare);
    try {
      const { startUs, endUs } = this.range(stage.document, o);
      const fps = Math.min(30, o.framerate ?? 12);
      const frames = Math.max(1, Math.round(((endUs - startUs) / 1e6) * fps));
      const gif = await gifWriter(width, height);
      const copy = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
      let shown = 0;
      for (let i = 0; i < frames; i++) {
        o.abortSignal?.throwIfAborted();
        await breathe();
        await stage.render(startUs + Math.round((i * 1e6) / fps));
        copy.drawImage(stage.canvas, 0, 0);
        // GIF counts in hundredths of a second, so the remainder carries over to the next frame.
        const until = Math.round(((i + 1) * 100) / fps);
        gif.add(copy.getImageData(0, 0, width, height).data, (until - shown) * 10);
        shown = until;
        o.onProgress?.(i + 1, i + 1, frames);
      }
      return gif.finish();
    } finally {
      stage.dispose();
    }
  }

  async exportAudio(page: Id, o: ExportAudioOptions): Promise<Blob> {
    const mimeType = o.mimeType ?? 'audio/wav';
    const from = o.snapshot ?? this.store.state;
    if (!['audio/wav', 'audio/mpeg', 'audio/mp4'].includes(mimeType)) {
      throw new NotSupportedError(`Exporting ${mimeType}`);
    }
    const state: SceneState = this.forExport({ ...from, blocks: { ...from.blocks } });
    const evaluator: Evaluator = new Evaluator(() => state, this.measurer.measure);
    const document = compile(evaluator, page, this.resolve, await this.duckingFor(evaluator, page));
    const mixed = await mixSound({
      document,
      evaluator,
      ...this.range(document, o),
      openAudio,
      sampleRate: o.sampleRate,
      signal: o.abortSignal,
    });
    return mimeType === 'audio/wav'
      ? wav(mixed)
      : encodeSound(mixed, mimeType as 'audio/mpeg', o.audioBitrate, o.abortSignal);
  }

  dispose(): void {
    for (const off of this.off) {
      off();
    }
    this.preview?.destroy();
    this.preview = null;
    this.backend = null;
    this.project = null;
  }
}

function wav(buffer: AudioBuffer): Blob {
  const { numberOfChannels: channels, length, sampleRate } = buffer;
  const view = new DataView(new ArrayBuffer(44 + length * channels * 2));
  const text = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(at + i, s.charCodeAt(i));
    }
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + length * channels * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, length * channels * 2, true);
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  for (let i = 0, at = 44; i < length; i++) {
    for (let c = 0; c < channels; c++, at += 2) {
      const s = Math.max(-1, Math.min(1, data[c]![i]!));
      view.setInt16(at, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}
