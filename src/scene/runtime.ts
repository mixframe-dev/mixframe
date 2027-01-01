/** What a scene needs from whatever plays, draws and exports it. `src/render` has the implementation. */
import type { StreamTargetChunk } from 'mediabunny';
import type { Loudness } from '../media/audio/loudness';
import type { Wave, WaveOptions } from '../media/audio/waveform';
import type { DesignBlockId, SceneState, Unsubscribe } from './document/types';
import type { Evaluator } from './document/evaluator';
import type { DuckCurve } from './sound/ducking';
import type { Watermark } from './watermark';

type Id = DesignBlockId;
export interface ExportRange {
  /** The document to export, when it isn't the one being edited. @internal */
  snapshot?: SceneState;
  timeOffset?: number;
  duration?: number;
  abortSignal?: AbortSignal;
}
/** What goes over exports: words, a picture, or a function that says which. */
export type WatermarkSetting = Watermark | null | (() => Watermark | null | Promise<Watermark | null>);
export interface ExportVideoOptions extends ExportRange {
  /** @internal For what the editor makes for itself. */
  bare?: boolean;
  mimeType?: 'video/mp4' | 'video/webm' | 'image/gif';
  targetWidth?: number;
  targetHeight?: number;
  framerate?: number;
  videoBitrate?: number;
  onProgress?: (renderedFrames: number, encodedFrames: number, totalFrames: number) => void;
  /** Write an MP4 or WebM here while it is made, instead of returning it: a file from `showSaveFilePicker()`, or a stream of your own that can write at a position. The result is then empty. */
  to?: WritableStream<StreamTargetChunk>;
}
export interface ExportAudioOptions extends ExportRange {
  mimeType?: 'audio/wav' | 'audio/mpeg' | 'audio/mp4';
  sampleRate?: number;
  /** Bits a second, for MP3 and M4A. Default 192000. */
  audioBitrate?: number;
}
export interface ExportImageOptions {
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
  quality?: number;
  jpegQuality?: number;
  webpQuality?: number;
  targetWidth?: number;
  targetHeight?: number;
  time?: number;
  /** @internal */
  snapshot?: SceneState;
  /** @internal For what the editor makes for itself. */
  bare?: boolean;
}
export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  /** Its soundtracks, in the order of the file. */
  sounds?: AudioTrackInfo[];
}
export interface AudioTrackInfo {
  audioCodec: string;
  channels: number;
  sampleRate: number;
  audioDuration: number;
  numAudioPackets: number;
  numAudioFrames: number;
  trackName: string;
  trackIndex: number;
  /** ISO 639-2, `und` when the file doesn't say. */
  language: string;
}
/** Everything worth knowing about a file when handing a cut to another editor. */
export interface MediaDetails {
  duration?: number;
  width?: number;
  height?: number;
  hasAudio?: boolean;
  fps?: number;
  channels?: number;
  sampleRate?: number;
  start?: number;
  reel?: string;
  size?: number;
  videoCodec?: string;
  audioCodec?: string;
}
export type MediaState =
  { type: 'Ready' } | { type: 'Pending'; progress: number } | { type: 'Error'; error: string };

export interface MediaRuntime {
  /** What the document looks like at a moment. */
  readonly evaluator: Evaluator;
  /** Goes over every finished picture and film. */
  watermark: WatermarkSetting;
  /** Draw a page live on a canvas. `size` is the canvas's CSS size. */
  attach(canvas: HTMLCanvasElement, size: { width: number; height: number }): void;
  resize(width: number, height: number): void;
  showPage(page: Id | null): void;
  /** Shows a canvas in place of a picture, wherever that is used, until it is null again. Call it again when the canvas has changed. */
  paint(uri: string, canvas: HTMLCanvasElement | OffscreenCanvas | null): void;
  /** Have a picture ready before it is used, or let go of one. */
  keepPicture(uri: string, picture: ImageBitmap | null): void;
  /** Get the preview's canvas right after every drawn frame. */
  watchFrames(fn: (canvas: HTMLCanvasElement | OffscreenCanvas) => void): Unsubscribe;
  /** The soundtracks of a file that has been read, or null. */
  sounds(uri: string): AudioTrackInfo[] | null;
  /** Frames of a file at given times, in order, scaled to a height. */
  readFrames(
    uri: string,
    times: readonly number[],
    height: number,
  ): AsyncGenerator<{ index: number; image: ImageData }>;
  describe(uri: string, from?: Blob): Promise<MediaDetails>;
  duckingNow(page: Id): Promise<Map<Id, DuckCurve>>;
  /** Loudness of the finished mix, or of some clips on their own. */
  loudness(page: Id, options?: ExportRange & { clips?: readonly Id[] }): Promise<Loudness>;
  dispose(): void;
  seek(page: Id, time: number): void;
  setPlaying(page: Id, playing: boolean): void;
  isPlaying(page: Id): boolean;
  soloing(id: Id): boolean;
  readonly soloTime: number;
  setSolo(id: Id | null): void;
  soloSeek(local: number): void;
  probe(uri: string): Promise<MediaInfo>;
  imageSize(uri: string): Promise<{ width: number; height: number }>;
  videoThumbnails(
    uri: string,
    height: number,
    from: number,
    to: number,
    count: number,
    onFrame: (index: number, result: ImageData | Error) => void,
  ): () => void;
  audioPeaks(uri: string, duration: number, bucketsPerSecond: number): Promise<Float32Array>;
  wave(uri: string, options: WaveOptions): Promise<Wave>;
  frameAt(uri: string, time: number, height: number): Promise<ImageData | null>;
  exportImage(page: Id, options: ExportImageOptions): Promise<Blob>;
  exportVideo(page: Id, options: ExportVideoOptions): Promise<Blob>;
  exportAudio(page: Id, options: ExportAudioOptions): Promise<Blob>;
  mediaState(id: Id): MediaState;
  onMediaState(fn: (id: Id) => void): Unsubscribe;
}
