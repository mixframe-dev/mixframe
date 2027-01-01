import { EngineError } from '../../core/errors';
import { unzip } from '../../core/files/zip';
import type { ExportOptions, ExportTarget, Dialog } from './types';
import type { Mixframe } from '../sdk';
import { isLottie, lottieInfo } from '../../media/lottie';
import { isHeavy } from '../../media/video/light-copies';
import { LottieSurface } from '../../render/lottie';
import type { AssetDefinition } from '../../scene/api/asset';
import type { DesignBlockId } from '../../scene/document/types';
import type { StoredFile } from '../../storage/storage';

type Id = DesignBlockId;

const EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'image/gif': 'gif',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'audio/wav': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'application/json': 'json',
};

export class UtilsAPI {
  constructor(private readonly sdk: Mixframe) {}
  loadFile(o: { accept: string; returnType: 'dataURL' | 'text' | 'objectURL' }): Promise<string>;
  loadFile(o: { accept: string; returnType: 'blob' }): Promise<Blob>;
  loadFile(o: { accept: string; returnType: 'arrayBuffer' }): Promise<ArrayBuffer>;
  loadFile(o: { accept: string; returnType?: 'File' }): Promise<File>;
  async loadFile({ accept, returnType = 'File' }: { accept: string; returnType?: string }): Promise<unknown> {
    const [file] = await this.pickFiles(accept, false);
    if (!file) {
      throw new DOMException('No file was chosen', 'AbortError');
    }
    if (returnType === 'text') {
      return file.text();
    }
    if (returnType === 'arrayBuffer') {
      return file.arrayBuffer();
    }
    if (returnType === 'objectURL') {
      return URL.createObjectURL(file);
    }
    if (returnType === 'dataURL') {
      return new Promise((ok, no) => {
        const r = new FileReader();
        r.onload = () => ok(r.result);
        r.onerror = () => no(r.error);
        r.readAsDataURL(file);
      });
    }
    return file;
  }

  pickFiles(accept: string, multiple = true): Promise<File[]> {
    return new Promise((resolve) => {
      const i = Object.assign(document.createElement('input'), { type: 'file', accept, multiple });
      i.onchange = () => resolve([...(i.files ?? [])]);
      i.oncancel = () => resolve([]);
      i.click();
    });
  }

  async downloadFile(file: Blob | string, mimeType?: string, name?: string): Promise<void> {
    const blob = typeof file === 'string' ? new Blob([file], { type: mimeType ?? 'text/plain' }) : file;
    const type = mimeType ?? blob.type;
    const url = URL.createObjectURL(blob);
    const ext = EXT[type] ?? 'txt';
    Object.assign(document.createElement('a'), { href: url, download: name ?? `export.${ext}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /** Use a file straight from memory. The address dies with the page, so set an `uploadFile` action for anything you save. */
  async localUpload(file: File): Promise<AssetDefinition> {
    if (/\.(json|lottie)$/i.test(file.name)) {
      return this.animation(file);
    }
    const uri = URL.createObjectURL(file);
    const kind = file.type.split('/')[0]!;
    const size =
      kind === 'image'
        ? await this.sdk.engine.runtime.imageSize(uri)
        : kind === 'video' || kind === 'audio'
          ? await this.sdk.engine.runtime.probe(uri)
          : null;
    if (!size) {
      URL.revokeObjectURL(uri);
      throw new EngineError(`${file.name} is not a video, image or sound`);
    }
    return {
      id: crypto.randomUUID(),
      label: { en: file.name },
      meta: {
        uri,
        mimeType: file.type,
        kind,
        ...(size.width ? { width: size.width, height: size.height } : {}),
        ...('duration' in size ? { duration: String(size.duration) } : {}),
      } as never,
    };
  }

  /** Keep a file: with your storage when there is one, in memory otherwise. Unreadable formats go to your media service first. */
  async store(file: File, progress: (n: number) => void = () => {}): Promise<AssetDefinition> {
    const d = await this.place(file, progress);
    const { media } = this.sdk.edits.interchange;
    const uri = d.meta!.uri!;
    // Other editors find footage by name, timecode and reel, so those are kept from the start.
    media.note(uri, { name: file.name, size: file.size });
    for (const tell of this.sdk.onFile) {
      tell(uri, file);
    }
    // A file that stayed where it is may be known here by name only, so it is read from its address.
    void media.read(
      uri,
      (d.meta!.mimeType ?? file.type).split('/')[0] as 'video',
      uri.startsWith('file:') ? undefined : file,
    );
    return d;
  }

  /** A Lottie file, plain or packed, as something for the library. */
  private async animation(file: File): Promise<AssetDefinition> {
    let text: string;
    if (/\.lottie$/i.test(file.name)) {
      const list = await unzip(file);
      const entry = list.find((f) => /^(animations|a)\/[^/]+\.json$/i.test(f.name));
      if (!entry) {
        throw new EngineError(`${file.name} has no animation in it`);
      }
      text = await (await entry.blob()).text();
    } else {
      text = await file.text();
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!isLottie(data)) {
      throw new EngineError(`${file.name} is not a Lottie animation`);
    }
    const blob = new File([text], file.name.replace(/\.\w+$/, '.json'), { type: 'application/json' });
    const uri = this.sdk.storage
      ? (
          await this.sdk.storage.upload(blob, {
            signal: new AbortController().signal,
            progress: () => {},
            kind: 'file',
          })
        ).uri
      : URL.createObjectURL(blob);
    const info = lottieInfo(data);
    const s = new LottieSurface(this.sdk.engine.editor.getAbsoluteURI(uri), 320);
    let thumbUri = '';
    try {
      await s.ready;
      s.show(info.duration / 2);
      thumbUri = s.canvas?.toDataURL() ?? '';
    } finally {
      s.close();
    }
    return {
      id: crypto.randomUUID(),
      label: { en: file.name },
      meta: {
        uri,
        mimeType: 'application/json',
        kind: 'lottie',
        width: Math.round(info.width),
        height: Math.round(info.height),
        duration: String(info.duration),
        ...(thumbUri ? { thumbUri } : {}),
      } as never,
    };
  }

  private async place(file: File, progress: (n: number) => void): Promise<AssetDefinition> {
    if (/\.(json|lottie)$/i.test(file.name)) {
      return this.animation(file);
    }
    const { sdk } = this;
    const { runtime } = sdk.engine;
    const storage = sdk.storage;
    const kind = file.type.split('/')[0]!;
    const read = async (uri: string): Promise<Partial<StoredFile>> =>
      kind === 'image'
        ? runtime.imageSize(uri)
        : runtime
            .probe(uri)
            .then(({ duration, width, height }) => ({ duration, ...(width ? { width, height } : {}) }));
    const define = (f: StoredFile): AssetDefinition => ({
      id: crypto.randomUUID(),
      label: { en: file.name },
      meta: {
        ...f,
        kind: (f.mimeType ?? file.type).split('/')[0],
        ...(f.duration ? { duration: String(f.duration) } : {}),
      } as never,
    });
    if (!storage && !sdk.config.media) {
      return this.localUpload(file);
    }
    const there = await storage?.link?.(file);
    if (there) {
      return define({ uri: there, mimeType: file.type, ...(await read(there)) });
    }
    const local = URL.createObjectURL(file);
    let info: Partial<StoredFile> | null = null;
    let stored: StoredFile | null = null;
    try {
      info = await read(local);
    } catch (e) {
      if (!sdk.config.media || kind === 'image') {
        throw e;
      }
    }
    if (storage) {
      stored = await storage.upload(file, { signal: new AbortController().signal, progress, kind });
    }
    if (!info) {
      const r = await sdk.work(
        'media',
        {
          task: 'transcode',
          media: {
            uri: stored?.uri ?? local,
            mimeType: file.type,
            name: file.name,
            ...(stored ? {} : { blob: file }),
          },
        },
        'Converting',
      );
      const out = await sdk.generator.keep(r.outputs![0]!, kind as 'video', file.name);
      return define(out);
    }
    const kept: StoredFile = { mimeType: file.type, ...info, ...(stored ?? { uri: local }) };
    if (kind === 'video' && sdk.config.media && sdk.config.lightCopies !== false) {
      void (Math.min(kept.width ?? 0, kept.height ?? 0) > 1080 ? Promise.resolve(true) : isHeavy(kept.uri))
        .then((heavy) => (heavy ? this.proxy(kept, file) : undefined))
        .catch((e) => console.warn('No lighter copy was made, so playback uses the original', e));
    }
    if (stored) {
      URL.revokeObjectURL(local);
    }
    return define(kept);
  }

  /** Large footage plays from a lighter copy made by your media service. The scene remembers which. */
  private async proxy(f: StoredFile, file: File): Promise<void> {
    const { sdk } = this;
    const { engine } = sdk;
    const r = await sdk.work(
      'media',
      {
        task: 'proxy',
        media: {
          uri: f.uri,
          mimeType: file.type,
          name: file.name,
          width: f.width,
          height: f.height,
          duration: f.duration,
          ...(sdk.storage ? {} : { blob: file }),
        },
      },
      'Preparing',
    );
    if (!r.outputs?.length) {
      return;
    }
    const light = await sdk.generator.keep(r.outputs[0]!, 'video', `${file.name}-proxy`);
    const scene = engine.scene.get();
    engine.runtime.setProxy(f.uri, light.uri);
    if (scene !== null) {
      engine.store.absorb({ blocks: { [scene]: { maps: { meta: { [`proxy:${f.uri}`]: light.uri } } } } });
    }
  }

  private nameOf(mimeType: string): string {
    const s = this.sdk.engine.scene.get();
    const pages = this.sdk.engine.scene.getPages();
    const p = this.sdk.engine.scene.getCurrentPage();
    return `${(s !== null && this.sdk.engine.block.getName(s)) || 'Untitled'}${pages.length > 1 && p !== null ? `, ${this.sdk.edits.sequences.name(p)}` : ''}${mimeType.startsWith('audio/') ? ' (sound)' : ''}`;
  }

  /** What a finished file is called when it is saved. */
  fileOf(mimeType: string): string {
    return `${this.nameOf(mimeType)
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .trim()}.${EXT[mimeType] ?? mimeType.split('/')[1]}`;
  }

  async export(options: ExportOptions = {}): Promise<{ blobs: [Blob]; options: ExportOptions }> {
    const { engine } = this.sdk;
    const page = engine.scene.getCurrentPage();
    if (page === null) {
      throw new EngineError('There is no scene to export');
    }
    if (
      options.where === 'service' ||
      (options.where === undefined &&
        this.sdk.config.render &&
        (options.mimeType ?? 'video/mp4').startsWith('video/'))
    ) {
      return this.render(options);
    }
    const mimeType = options.mimeType ?? 'video/mp4';
    const o = { ...options, mimeType } as never;
    // A single picture is quick. Everything else is made from a copy of the document while editing goes on.
    if (mimeType.startsWith('image/') && mimeType !== 'image/gif') {
      return { blobs: [await engine.block.export(page, o)], options: { ...options, mimeType } };
    }
    const to = options.keep ? null : await this.target(mimeType);
    engine.editor.addUndoStep();
    const snapshot = engine.store.state;
    const video = !mimeType.startsWith('audio/') && mimeType !== 'image/gif';
    const item = this.sdk.exports.add(
      this.nameOf(mimeType),
      this.fileOf(mimeType),
      async ({ signal, progress }) => {
        const all = {
          ...(o as object),
          snapshot,
          abortSignal: signal,
          ...(to && video ? { to: to.stream } : {}),
        };
        const made = mimeType.startsWith('audio/')
          ? await engine.block.exportAudio(page, all)
          : await engine.block.exportVideo(page, {
              ...all,
              onProgress: (r: number, e: number, t: number) => {
                progress(e / t);
                options.onProgress?.(r, e, t);
              },
            });
        if (to && !video) {
          await this.pour(made, to.stream);
        }
        return made;
      },
      { to },
    );
    options.abortSignal?.addEventListener('abort', () => item.cancel(), { once: true });
    return { blobs: [await item.done], options: { ...options, mimeType } };
  }

  /** Where the host wants this export to go, if it says. */
  private async target(mimeType: string): Promise<ExportTarget | null> {
    const ask = this.sdk.config.exportTo;
    if (!ask) {
      return null;
    }
    const to = await ask(this.fileOf(mimeType), mimeType);
    if (!to) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    return to;
  }

  private async pour(file: Blob, stream: WritableStream): Promise<void> {
    const w = stream.getWriter();
    const PART = 4 * 1024 * 1024;
    for (let at = 0; at < file.size; at += PART) {
      await w.write({
        type: 'write',
        position: at,
        data: new Uint8Array(await file.slice(at, at + PART).arrayBuffer()),
      });
    }
    await w.close();
  }

  /** Hand the scene to your render service. */
  private async render(options: ExportOptions): Promise<{ blobs: [Blob]; options: ExportOptions }> {
    const { sdk } = this;
    const scene = await sdk.engine.scene.saveToString();
    const { onProgress: _, abortSignal, where: __, keep, ...rest } = options;
    const to = keep ? null : await this.target(options.mimeType ?? 'video/mp4');
    const abort = new AbortController();
    const mimeType = options.mimeType ?? 'video/mp4';
    if (!sdk.config.render) {
      throw new EngineError('No render service is connected');
    }
    if (/"(blob|file):/.test(scene)) {
      throw new EngineError(
        'Some media only exists in this browser, so it can’t be rendered elsewhere. Upload it first, or export on this device',
      );
    }
    abortSignal?.addEventListener('abort', () => abort.abort(), { once: true });
    const item = sdk.exports.add(
      `${this.nameOf(mimeType)}`,
      this.fileOf(mimeType),
      async ({ signal, progress }) => {
        signal.addEventListener('abort', () => abort.abort(), { once: true });
        const r = await sdk.work(
          'render',
          { scene, options: { ...rest, mimeType } },
          'Export',
          abort.signal,
          (value) => progress(value),
        );
        const out = r.outputs?.[0];
        if (!out) {
          throw new EngineError('The render service finished without a file');
        }
        let blob = out.blob;
        if (!blob) {
          const f = await fetch(out.uri ?? `data:${out.mimeType ?? mimeType};base64,${out.base64}`);
          if (!f.ok) {
            throw new EngineError('The finished file could not be downloaded');
          }
          blob = await f.blob();
        }
        if (to) {
          await this.pour(blob, to.stream);
        }
        return blob;
      },
      { alone: true, to },
    );
    return { blobs: [await item.done], options: { ...options, mimeType } };
  }

  showLoadingDialog(
    o: {
      title?: string;
      message?: string | string[];
      progress?: Dialog['progress'];
      cancelLabel?: string;
      onAbort?: () => void;
    } = {},
  ) {
    const { ui } = this.sdk;
    const id = ui.showDialog({
      type: 'loading',
      content: { title: o.title, message: o.message ?? '' },
      progress: o.progress ?? 'indeterminate',
      clickOutsideToClose: false,
      ...(o.onAbort
        ? {
            cancel: {
              label: o.cancelLabel ?? 'Cancel',
              onClick: ({ id }) => {
                ui.closeDialog(id);
                o.onAbort!();
              },
            },
          }
        : {}),
    });
    return {
      dialogId: id,
      close: () => ui.closeDialog(id),
      updateProgress: (progress: Dialog['progress']) => ui.updateDialog(id, { progress }),
      showSuccess: (c: { title?: string; message: string | string[] }) =>
        ui.updateDialog(id, {
          type: 'success',
          content: c,
          progress: undefined,
          cancel: undefined,
          clickOutsideToClose: true,
        }),
      showError: (c: { title?: string; message: string | string[] }) =>
        ui.updateDialog(id, {
          type: 'error',
          content: c,
          progress: undefined,
          cancel: undefined,
          clickOutsideToClose: true,
        }),
    };
  }

  generateBlockName(id: Id): string {
    const b = this.sdk.engine.block;
    const type = b.getType(id).split('/').pop()!;
    const name = b.getName(id);
    if (name) {
      return name;
    }
    if (type === 'text') {
      return b.getString(id, 'text/text').slice(0, 40) || 'Text';
    }
    const fill = b.supportsFill(id) ? b.getFill(id) : null;
    const media =
      type === 'audio'
        ? b.getString(id, 'audio/fileURI')
        : fill === null
          ? ''
          : /fill\/(image|video)$/.exec(b.getType(fill))?.[1]
            ? b.getString(
                fill,
                b.getType(fill).endsWith('image') ? 'fill/image/imageFileURI' : 'fill/video/fileURI',
              )
            : '';
    if (/^project:/.test(media)) {
      return this.sdk.edits.interchange.media.record(media).name;
    }
    if (/^(https?:|\/|\w)/.test(media) && !/^(blob|data):/.test(media)) {
      return decodeURIComponent(media.split(/[?#]/)[0]!.split('/').pop()!);
    }
    const known = media ? this.sdk.edits.interchange.media.record(media).name : '';
    if (known) {
      return known;
    }
    const shape = b.supportsShape(id) ? b.getShape(id) : null;
    const word = media
      ? type === 'audio'
        ? 'audio'
        : 'clip'
      : shape !== null
        ? b.getType(shape).split('/').pop()!
        : type;
    return word[0]!.toUpperCase() + word.slice(1).replace(/_/g, ' ');
  }

  supportsVideoDecode(): boolean {
    return typeof VideoDecoder !== 'undefined';
  }

  async supportsVideoEncode(): Promise<boolean> {
    return (
      typeof VideoEncoder !== 'undefined' &&
      !!(
        await VideoEncoder.isConfigSupported({ codec: 'avc1.4d0028', width: 1280, height: 720 }).catch(
          () => null,
        )
      )?.supported
    );
  }
}
