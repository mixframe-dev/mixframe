/** `FontFace` and the set of loaded fonts, for Node. */
import { GlobalFonts } from '@napi-rs/canvas';

export class NodeFontFace {
  status: 'unloaded' | 'loading' | 'loaded' | 'error' = 'unloaded';
  constructor(
    readonly family: string,
    private readonly source: string | BufferSource,
    readonly descriptors: Record<string, string> = {},
  ) {}

  async load(): Promise<this> {
    this.status = 'loading';
    let data: Uint8Array;
    if (typeof this.source === 'string') {
      const address = /url\(\s*["']?(.*?)["']?\s*\)/.exec(this.source)?.[1];
      const response = await fetch(address ?? this.source);
      if (!response.ok) {
        this.status = 'error';
        throw new DOMException(`The font answered ${response.status}`, 'NetworkError');
      }
      data = new Uint8Array(await response.arrayBuffer());
    } else {
      data = new Uint8Array(ArrayBuffer.isView(this.source) ? this.source.buffer : this.source);
    }
    GlobalFonts.register(Buffer.from(data), this.family.replace(/^["']|["']$/g, ''));
    this.status = 'loaded';
    return this;
  }
}
/** What workers call `self.fonts`. */
export class NodeFontFaceSet extends Set<NodeFontFace> {
  readonly ready = Promise.resolve(this);
  readonly status = 'loaded';
  async load(): Promise<NodeFontFace[]> {
    return [];
  }

  check(): boolean {
    return true;
  }
}
