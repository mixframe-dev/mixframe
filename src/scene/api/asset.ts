import type { BlockAPI } from './block';
import { EngineError } from '../../core/errors';
import type { SceneAPI } from './scene';
import type { DesignBlockId, Unsubscribe } from '../document/types';

export interface AssetMeta {
  uri?: string;
  thumbUri?: string;
  mimeType?: string;
  kind?: string;
  blockType?: string;
  fillType?: string;
  shapeType?: string;
  width?: number;
  height?: number;
  duration?: string;
  [key: string]: unknown;
}
export interface AssetResult {
  id: string;
  label?: string;
  tags?: string[];
  groups?: string[];
  meta?: AssetMeta;
  payload?: Record<string, unknown>;
}
export interface CompleteAssetResult extends AssetResult {
  context: { sourceId: string };
}
export interface AssetDefinition {
  id: string;
  label?: string | Record<string, string>;
  tags?: string[] | Record<string, string[]>;
  groups?: string[];
  meta?: AssetMeta;
  payload?: Record<string, unknown>;
}
export interface AssetQueryData {
  query?: string;
  page: number;
  perPage: number;
  tags?: string | string[];
  groups?: string[];
}
export interface AssetsQueryResult {
  assets: AssetResult[];
  currentPage: number;
  nextPage?: number;
  total: number;
}
export interface AssetSource {
  id: string;
  findAssets(query: AssetQueryData): Promise<AssetsQueryResult | undefined>;
  fetchAsset?(id: string): Promise<AssetResult | null>;
  getGroups?(): Promise<string[]>;
  applyAsset?(asset: CompleteAssetResult): Promise<DesignBlockId | undefined>;
  applyAssetToBlock?(asset: CompleteAssetResult, block: DesignBlockId): Promise<void>;
  addAsset?(asset: AssetDefinition): void;
  removeAsset?(id: string): void;
  getSupportedMimeTypes?(): string[] | undefined;
  credits?: { name: string; url?: string };
  license?: { name: string; url?: string };
}
type Event = 'added' | 'removed' | 'updated';

export class AssetAPI {
  private sources = new Map<string, AssetSource>();
  private listeners: Record<Event, Set<(id: string) => void>> = {
    added: new Set(),
    removed: new Set(),
    updated: new Set(),
  };

  constructor(
    private readonly block: BlockAPI,
    private readonly scene: SceneAPI,
  ) {}

  private emit(e: Event, id: string): void {
    for (const fn of [...this.listeners[e]]) {
      fn(id);
    }
  }

  private on(e: Event, fn: (id: string) => void): Unsubscribe {
    this.listeners[e].add(fn);
    return () => void this.listeners[e].delete(fn);
  }

  private source(id: string): AssetSource {
    const s = this.sources.get(id);
    if (!s) {
      throw new EngineError(`Unknown asset source "${id}"`);
    }
    return s;
  }

  addSource(source: AssetSource): void {
    if (this.sources.has(source.id)) {
      throw new EngineError(`Asset source "${source.id}" already exists`);
    }
    this.sources.set(source.id, source);
    this.emit('added', source.id);
  }

  addLocalSource(
    id: string,
    supportedMimeTypes?: string[],
    applyAsset?: AssetSource['applyAsset'],
    applyAssetToBlock?: AssetSource['applyAssetToBlock'],
  ): void {
    const assets: AssetResult[] = [];
    this.addSource({
      id,
      applyAsset,
      applyAssetToBlock,
      getSupportedMimeTypes: () => supportedMimeTypes,
      addAsset: (a) => {
        assets.push({
          ...a,
          label: typeof a.label === 'object' ? Object.values(a.label)[0] : a.label,
          tags: Array.isArray(a.tags) ? a.tags : Object.values(a.tags ?? {}).flat(),
        });
      },
      removeAsset: (assetId) => {
        const i = assets.findIndex((a) => a.id === assetId);
        if (i >= 0) {
          assets.splice(i, 1);
        }
      },
      fetchAsset: async (assetId) => assets.find((a) => a.id === assetId) ?? null,
      getGroups: async () => [...new Set(assets.flatMap((a) => a.groups ?? []))],
      findAssets: async (q) => {
        const words = (q.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        const tags = q.tags === undefined ? [] : [q.tags].flat();
        const hits = assets.filter(
          (a) =>
            words.every((w) => `${a.label ?? ''} ${(a.tags ?? []).join(' ')}`.toLowerCase().includes(w)) &&
            (!q.groups?.length || q.groups.some((g) => a.groups?.includes(g))) &&
            tags.every((t) => a.tags?.includes(t)),
        );
        const start = q.page * q.perPage;
        return {
          assets: hits.slice(start, start + q.perPage),
          currentPage: q.page,
          nextPage: start + q.perPage < hits.length ? q.page + 1 : undefined,
          total: hits.length,
        };
      },
    });
  }

  removeSource(id: string): void {
    if (this.sources.delete(id)) {
      this.emit('removed', id);
    }
  }

  findAllSources(): string[] {
    return [...this.sources.keys()];
  }

  async findAssets(
    sourceId: string,
    query: AssetQueryData,
  ): Promise<{ assets: CompleteAssetResult[]; currentPage: number; nextPage?: number; total: number }> {
    const r = (await this.source(sourceId).findAssets(query)) ?? {
      assets: [],
      currentPage: query.page,
      total: 0,
    };
    return { ...r, assets: r.assets.map((a) => ({ ...a, context: { sourceId } })) };
  }

  async fetchAsset(sourceId: string, id: string): Promise<CompleteAssetResult | null> {
    const a = await this.source(sourceId).fetchAsset?.(id);
    return a ? { ...a, context: { sourceId } } : null;
  }

  async getGroups(id: string): Promise<string[]> {
    return (await this.source(id).getGroups?.()) ?? [];
  }

  getSupportedMimeTypes(id: string): string[] {
    return this.source(id).getSupportedMimeTypes?.() ?? [];
  }

  canManageAssets(id: string): boolean {
    return !!this.source(id).addAsset;
  }

  addAssetToSource(id: string, asset: AssetDefinition): void {
    const s = this.source(id);
    if (!s.addAsset) {
      throw new EngineError(`"${id}" is read-only`);
    }
    s.addAsset(asset);
    this.assetSourceContentsChanged(id);
  }

  removeAssetFromSource(id: string, assetId: string): void {
    this.source(id).removeAsset?.(assetId);
    this.assetSourceContentsChanged(id);
  }

  assetSourceContentsChanged(id: string): void {
    this.emit('updated', id);
  }

  onAssetSourceAdded = (fn: (id: string) => void): Unsubscribe => this.on('added', fn);
  onAssetSourceRemoved = (fn: (id: string) => void): Unsubscribe => this.on('removed', fn);
  onAssetSourceUpdated = (fn: (id: string) => void): Unsubscribe => this.on('updated', fn);

  /** Runs after `apply` put a new clip on the page. */
  added: ((id: DesignBlockId) => Promise<unknown>) | null = null;
  /** Add an asset to the page at the playhead. */
  /** @internal */
  steps: ((
    sourceId: string,
    asset: AssetResult,
    next: (sourceId: string, asset: AssetResult) => Promise<DesignBlockId | undefined>,
  ) => Promise<DesignBlockId | undefined>)[] = [];

  /** @internal */
  blockSteps: ((
    sourceId: string,
    asset: AssetResult,
    block: DesignBlockId,
    next: (sourceId: string, asset: AssetResult, block: DesignBlockId) => Promise<void>,
  ) => Promise<void>)[] = [];

  /** @internal */
  sourceOf(id: string): AssetSource {
    return this.source(id);
  }

  async apply(sourceId: string, asset: AssetResult): Promise<DesignBlockId | undefined> {
    const run =
      (i: number) =>
      (s: string, a: AssetResult): Promise<DesignBlockId | undefined> =>
        this.steps[i] ? this.steps[i]!(s, a, run(i + 1)) : this.applyNow(s, a);
    return run(0)(sourceId, asset);
  }

  private async applyNow(sourceId: string, asset: AssetResult): Promise<DesignBlockId | undefined> {
    const complete = { ...asset, context: { sourceId } };
    const custom = this.source(sourceId).applyAsset;
    if (custom) {
      return custom(complete);
    }
    const id = await this.defaultApplyAsset(complete);
    if (id !== undefined) {
      await this.added?.(id);
    }
    return id;
  }

  async applyToBlock(sourceId: string, asset: AssetResult, block: DesignBlockId): Promise<void> {
    const run =
      (i: number) =>
      (s: string, a: AssetResult, b: DesignBlockId): Promise<void> =>
        this.blockSteps[i] ? this.blockSteps[i]!(s, a, b, run(i + 1)) : this.applyToBlockNow(s, a, b);
    return run(0)(sourceId, asset, block);
  }

  private async applyToBlockNow(sourceId: string, asset: AssetResult, block: DesignBlockId): Promise<void> {
    const complete = { ...asset, context: { sourceId } };
    const custom = this.source(sourceId).applyAssetToBlock;
    return custom ? custom(complete, block) : this.defaultApplyAssetToBlock(complete, block);
  }

  private kindOf(m: AssetMeta): 'video' | 'image' | 'audio' | 'shape' | 'text' | 'lottie' {
    const t = `${m.blockType ?? ''} ${m.fillType ?? ''} ${m.kind ?? ''} ${m.mimeType ?? ''}`;
    return m.shapeType
      ? 'shape'
      : /lottie/.test(t)
        ? 'lottie'
        : /audio/.test(t)
          ? 'audio'
          : /video/.test(t)
            ? 'video'
            : /text/.test(t)
              ? 'text'
              : 'image';
  }

  async defaultApplyAsset(asset: AssetResult): Promise<DesignBlockId | undefined> {
    const page = this.scene.getCurrentPage();
    if (page === null) {
      throw new EngineError('There is no page to add to');
    }
    const meta = asset.meta ?? {};
    const chosen = String(this.block.findAllSelected());
    const time = this.block.getPlaybackTime(page);
    const frame = { width: this.block.getWidth(page), height: this.block.getHeight(page) };
    const kind = this.kindOf(meta);
    let id: DesignBlockId;
    if (kind === 'video') {
      id = await this.block.addVideo(meta.uri!, meta.width ?? 1920, meta.height ?? 1080, {
        parent: this.newTrack(page),
        timeline: { timeOffset: time },
      });
      const w = this.block.getVideoWidth(id);
      const h = this.block.getVideoHeight(id);
      if (!meta.width && w && h) {
        const k = Math.min(frame.width / w, frame.height / h);
        this.block.setSize(id, w * k, h * k);
        this.block.setPosition(id, (frame.width - w * k) / 2, (frame.height - h * k) / 2);
      }
    } else if (kind === 'image') {
      id = await this.block.addImage(meta.uri!, {
        parent: this.newTrack(page),
        timeline: { timeOffset: time },
      });
    } else if (kind === 'lottie') {
      id = await this.block.addLottie(meta.uri!, {
        parent: this.newTrack(page),
        timeline: { timeOffset: time },
      });
      if (typeof asset.label === 'string') {
        this.block.setName(id, asset.label.replace(/\.\w+$/, ''));
      }
    } else if (kind === 'audio') {
      id = this.block.create('audio', true);
      this.block.setString(id, 'audio/fileURI', meta.uri!);
      this.block.setTimeOffset(id, time);
      this.block.appendChild(this.newTrack(page), id);
      try {
        await this.block.forceLoadAVResource(id);
      } catch (e) {
        this.block.destroy(id);
        throw e;
      }
      this.block.setDuration(id, this.block.getTrimLength(id));
    } else {
      id = this.block.create(kind === 'text' ? 'text' : 'graphic', true);
      if (kind === 'shape') {
        this.block.setShape(id, this.block.createShape(meta.shapeType!, true));
        this.block.setFill(id, this.block.createFill('color', true));
        const s = Math.min(frame.width, frame.height) * 0.35;
        this.block.setSize(id, s, s);
        if (meta.shapeType!.endsWith('line')) {
          this.block.setSize(id, s * 2, 1);
          this.block.setFillEnabled(id, false);
          this.block.setStrokeEnabled(id, true);
          this.block.setStrokeWidth(id, 12);
          this.block.setStrokeColor(id, { r: 1, g: 1, b: 1, a: 1 });
        }
      } else {
        this.block.replaceText(id, asset.label ?? 'Text');
        this.block.setFillSolidColor(id, 1, 1, 1, 1);
        this.block.setTextFontSize(id, frame.height * 0.09);
      }
      for (const [k, v] of Object.entries((asset.payload?.properties ?? {}) as Record<string, unknown>)) {
        this.setAny(id, k, v);
      }
      this.block.setTimeOffset(id, time);
      this.block.appendChild(this.newTrack(page), id);
      this.block.setPosition(
        id,
        (frame.width - this.block.getFrameWidth(id)) / 2,
        (frame.height - this.block.getFrameHeight(id)) / 2,
      );
    }
    this.inside?.startAt(id, time);
    this.block.setName(id, asset.label ?? '');
    this.block.setKind(id, kind);
    // Reading a file takes a moment. Whatever was clicked meanwhile stays selected.
    if (String(this.block.findAllSelected()) === chosen) {
      this.block.select(id);
    }
    return id;
  }

  /** Assign a property of any type; the schema picks the right setter. */
  setAny(id: DesignBlockId, key: string, v: unknown): void {
    const type = this.block.getPropertyType(key);
    if (type === 'Struct') {
      if (key.startsWith('fill/')) {
        this.block.setGradientColorStops(id, key, v as never);
      } else {
        this.block.setStruct(id, key, v as never);
      }
    } else {
      (this.block[`set${type}`] as (i: number, k: string, x: unknown) => void).call(this.block, id, key, v);
    }
  }

  /** Where new clips go: into the nested sequence that is open, if one is. */
  inside: { root(): DesignBlockId | null; startAt(id: DesignBlockId, time: number): void } | null = null;
  /** Where something new goes: a track of its own, or the page itself when there is no timeline. */
  private newTrack(page: DesignBlockId): DesignBlockId {
    if (this.scene.getMode() === 'Design') {
      return page;
    }
    const track = this.block.create('track', true);
    this.block.setBool(track, 'track/automaticallyManageBlockOffsets', false);
    this.block.appendChild(this.inside?.root() ?? page, track);
    return track;
  }

  async defaultApplyAssetToBlock(asset: AssetResult, block: DesignBlockId): Promise<void> {
    const meta = asset.meta ?? {};
    const kind = this.kindOf(meta);
    if (kind === 'shape') {
      return this.block.setShape(block, this.block.createShape(meta.shapeType!, true));
    }
    if (kind !== 'video' && kind !== 'image') {
      throw new EngineError('This asset cannot replace the content of a block');
    }
    const fill = this.block.createFill(kind, true);
    this.block.setString(
      fill,
      kind === 'video' ? 'fill/video/fileURI' : 'fill/image/imageFileURI',
      meta.uri!,
    );
    this.block.setFill(block, fill);
    if (kind === 'video') {
      await this.block.forceLoadAVResource(block);
    }
  }
}
