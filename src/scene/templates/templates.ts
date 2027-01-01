/** Templates: a finished film with a few parts left open, filled in by a person, a form or a table of data. */
import { retie } from './components';
import type { Edits } from '../edits';
import { EngineError } from '../../core/errors';
import type { SceneEngine } from '../engine';
import { isTemplate, type Scope } from '../document/locks';
import type { Color, DesignBlockId, SceneState, Typeface } from '../document/types';
import { bindable, parseColor } from '../document/variables';
import { definitionOf } from '../document/schema';

type Id = DesignBlockId;
export type FieldKind = 'text' | 'color' | 'number' | 'media' | 'font';
/** Something to fill in: a variable, or a clip that is open to change. */
export interface TemplateField {
  /** What `fill` and data files call it. */
  name: string;
  kind: FieldKind;
  label: string;
  value: string | number | Color | Typeface;
  /** What may go here, for media. */
  accepts?: ('image' | 'video' | 'audio')[];
  clip?: Id;
  variable?: string;
}
export type TemplateValues = Record<string, unknown>;
/** What a clip can leave open, in words. */
export const OPENINGS = {
  words: { label: 'The words', scopes: ['text/edit'], types: ['text'] },
  look: {
    label: 'Font and colors',
    scopes: ['text/character', 'fill/change', 'stroke/change', 'appearance/shadow'],
    types: ['text'],
  },
  media: {
    label: 'The picture, video or sound',
    scopes: ['fill/change', 'fill/changeType'],
    types: ['graphic', 'audio'],
  },
  crop: { label: 'Crop', scopes: ['layer/crop'], types: ['graphic'] },
  adjust: {
    label: 'Color and effects',
    scopes: ['appearance/adjustments', 'appearance/filter', 'appearance/effect'],
    types: ['graphic'],
  },
  place: {
    label: 'Place, size and rotation',
    scopes: ['layer/move', 'layer/resize', 'layer/rotate'],
    types: ['text', 'graphic', 'group'],
  },
  sound: { label: 'Volume', scopes: ['audio/change'], types: ['graphic', 'audio'] },
  timing: {
    label: 'When and how long',
    scopes: ['timeline/change'],
    types: ['text', 'graphic', 'group', 'audio'],
  },
  remove: { label: 'Delete it', scopes: ['lifecycle/destroy'], types: ['text', 'graphic', 'group', 'audio'] },
} as const satisfies Record<string, { label: string; scopes: readonly Scope[]; types: readonly string[] }>;
export type Opening = keyof typeof OPENINGS;

export class Templates {
  constructor(
    private readonly engine: SceneEngine,
    private readonly edits: Edits,
  ) {}

  private get b() {
    return this.engine.block;
  }

  private kind(id: Id): string {
    return this.b.getType(id).split('/').pop()!;
  }

  /** Whether anything is marked as open to change. */
  get active(): boolean {
    return isTemplate(this.engine.store.state);
  }

  // --- making one ---
  /** What applies to a clip, and whether it is open. */
  openings(id: Id): { id: Opening; label: string; open: boolean }[] {
    const t = this.kind(id);
    const media = t === 'audio' || (t === 'graphic' && this.mediaKind(id) !== null);
    const own = this.engine.store.get(id).scopes;
    return (Object.entries(OPENINGS) as [Opening, (typeof OPENINGS)[Opening]][])
      .filter(
        ([k, o]) =>
          (o.types as readonly string[]).includes(t) &&
          (media || !['media', 'crop', 'sound'].includes(k)) &&
          !(k === 'sound' && this.mediaKind(id) === 'image'),
      )
      .map(([k, o]) => ({ id: k, label: o.label, open: o.scopes.every((s) => own[s] === true) }));
  }

  isOpen(id: Id): boolean {
    return this.b.isPlaceholderEnabled(id);
  }

  /** Leave a clip open to change. The usual parts for its kind unless told which. */
  open(id: Id, parts?: Opening[]): void {
    const can = this.openings(id).map((o) => o.id);
    const want = parts ?? can.filter((p) => ['words', 'media', 'crop'].includes(p));
    const bad = want.find((p) => !can.includes(p));
    if (bad) {
      throw new EngineError(`A ${this.kind(id)} has no "${bad}" to leave open. It has: ${can.join(', ')}`);
    }
    const scopes = { ...this.engine.store.get(id).scopes };
    for (const p of can) {
      for (const s of OPENINGS[p].scopes) {
        delete scopes[s];
      }
    }
    for (const p of want.length ? want : can.slice(0, 1)) {
      for (const s of OPENINGS[p].scopes) {
        scopes[s] = true;
      }
    }
    this.engine.store.patch(id, { scopes });
    this.b.setPlaceholderEnabled(id, true);
    // Its field keeps one name, whatever is written in it later.
    if (!this.b.getName(id) && this.kind(id) === 'text') {
      const said = this.b.getString(id, 'text/text').split('\n')[0]!.trim().slice(0, 32);
      if (said && !/\{\{/.test(said)) {
        this.b.setName(id, said);
      }
    }
  }

  close(id: Id): void {
    const scopes = { ...this.engine.store.get(id).scopes };
    for (const o of Object.values(OPENINGS)) {
      for (const s of o.scopes) {
        delete scopes[s];
      }
    }
    this.engine.store.patch(id, { scopes });
    this.b.setPlaceholderEnabled(id, false);
  }

  /** What on a clip can follow a variable. */
  links(id: Id): { property: string; block: Id; label: string; type: string; variable: string | null }[] {
    const out: { property: string; block: Id; label: string; type: string; variable: string | null }[] = [];
    const add = (block: Id | null, property: string, label: string): void => {
      if (block === null) {
        return;
      }
      const d = definitionOf(this.engine.store.get(block).type, property);
      const type = d && bindable(property, d.type);
      if (type) {
        out.push({ property, block, label, type, variable: this.b.getVariableBinding(block, property) });
      }
    };
    const t = this.kind(id);
    const f = this.engine.store.get(id).fill;
    if (f !== null) {
      add(f, 'fill/color/value', 'Color');
      add(f, 'fill/image/imageFileURI', 'Picture');
      add(f, 'fill/video/fileURI', 'Video');
    }
    if (t === 'audio') {
      add(id, 'audio/fileURI', 'Sound');
    }
    if (t === 'text') {
      add(id, 'text/typeface', 'Font');
      add(id, 'text/fontSize', 'Size');
      add(id, 'backgroundColor/color', 'Background');
    }
    if (t !== 'audio') {
      add(id, 'stroke/color', 'Stroke');
      add(id, 'opacity', 'Opacity');
    }
    return out;
  }

  // --- filling one in ---
  private mediaKind(id: Id): 'image' | 'video' | 'audio' | null {
    if (this.kind(id) === 'audio') {
      return 'audio';
    }
    const f = this.engine.store.get(id).fill;
    const t = f === null ? '' : this.b.getType(f);
    return t.endsWith('fill/image') ? 'image' : t.endsWith('fill/video') ? 'video' : null;
  }

  private uriOf(id: Id): string {
    const k = this.mediaKind(id);
    const f = this.engine.store.get(id).fill;
    return k === 'audio'
      ? this.b.getString(id, 'audio/fileURI')
      : k === 'image'
        ? this.b.getString(f!, 'fill/image/imageFileURI')
        : k === 'video'
          ? this.b.getString(f!, 'fill/video/fileURI')
          : '';
  }

  /** Everything there is to fill in, in the order it appears. */
  fields(): TemplateField[] {
    const { variable, scene, runtime } = this.engine;
    const out: TemplateField[] = [];
    const KINDS = {
      String: 'text',
      Color: 'color',
      Number: 'number',
      Image: 'media',
      Typeface: 'font',
    } as const;
    const say = (s: string): string =>
      s
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .replace(/^./, (c) => c.toUpperCase());
    for (const key of variable.findAllKeys()) {
      const type = variable.getType(key);
      const uses = variable.findAllUses({ key });
      const get = {
        String: 'getString',
        Color: 'getColor',
        Number: 'getNumber',
        Image: 'getImage',
        Typeface: 'getTypeface',
      } as const;
      out.push({
        name: key,
        kind: KINDS[type],
        label: say(key),
        value: variable[get[type]](key),
        variable: key,
        ...(type === 'Image'
          ? {
              accepts: uses.some((u) => u.property?.includes('video'))
                ? ['video']
                : uses.some((u) => u.property?.includes('audio'))
                  ? ['audio']
                  : ['image'],
            }
          : {}),
      });
    }
    const root = scene.get();
    const clips: Id[] = [];
    const visit = (id: Id): void => {
      for (const c of this.b.getChildren(id)) {
        if (this.b.isPlaceholderEnabled(c)) {
          clips.push(c);
        }
        visit(c);
      }
    };
    if (root !== null) {
      visit(root);
    }
    clips.sort((x, y) => runtime.evaluator.start(x) - runtime.evaluator.start(y));
    const taken = new Set(out.map((f) => f.name));
    for (const id of clips) {
      const own = this.engine.store.get(id).scopes;
      const media = this.mediaKind(id);
      const text = this.kind(id) === 'text';
      if (!(text ? own['text/edit'] : media && own['fill/change'])) {
        continue;
      }
      const words = text ? this.b.getString(id, 'text/text') : '';
      // A text that only shows variables is filled in through them.
      if (text && /^\s*(\{\{[^{}]+\}\}\s*)+$/.test(words)) {
        continue;
      }
      let name =
        this.b.getName(id) ||
        (text
          ? words.split('\n')[0]!.slice(0, 32)
          : { image: 'Picture', video: 'Video', audio: 'Sound' }[media!]);
      const base = name;
      for (let n = 2; taken.has(name); n++) {
        name = `${base} ${n}`;
      }
      taken.add(name);
      out.push({
        name,
        label: name,
        kind: text ? 'text' : 'media',
        value: text ? words : this.uriOf(id),
        clip: id,
        ...(text ? {} : { accepts: media === 'audio' ? ['audio'] : ['image', 'video'] }),
      });
    }
    return out;
  }

  /** Put values in, by field name. Files are read first, so nothing is half done. */
  async fill(values: TemplateValues): Promise<void> {
    (await this.plan(values))();
  }

  /** The document as it would be with these values, leaving the open one as it is. */
  async snapshot(values: TemplateValues): Promise<SceneState> {
    const go = await this.plan(values);
    const { store, editor } = this.engine;
    return editor.asCreator(() => {
      editor.addUndoStep();
      const selected = [...store.selection];
      try {
        go();
        store.beforeStep?.();
        return store.state;
      } finally {
        store.revert();
        store.select(selected.filter((x) => store.has(x)));
      }
    });
  }

  /** One finished file for each row of values. `onFile` gets each as soon as it is done. */
  async batch(
    rows: readonly TemplateValues[],
    o: {
      mimeType?: 'video/mp4' | 'video/webm' | 'image/gif' | 'image/png' | 'image/jpeg';
      targetWidth?: number;
      targetHeight?: number;
      framerate?: number;
      time?: number;
      signal?: AbortSignal;
      onProgress?: (row: number, part: number) => void;
      onFile(file: Blob, row: number, values: TemplateValues): unknown;
    },
  ): Promise<void> {
    const { block } = this.engine;
    const { onFile, onProgress, signal, mimeType = 'video/mp4', time, ...size } = o;
    const page = this.edits.page();
    if (page === null) {
      throw new EngineError('There is no scene');
    }
    // Every row is read first: a mistake in the last one shows before hours of rendering, not after.
    const states: SceneState[] = [];
    for (const [i, row] of rows.entries()) {
      signal?.throwIfAborted();
      try {
        states.push(await this.snapshot(row));
      } catch (e) {
        throw new EngineError(`Row ${i + 1}: ${(e as Error).message}`);
      }
    }
    for (const [i, snapshot] of states.entries()) {
      signal?.throwIfAborted();
      const file = /png|jpeg/.test(mimeType)
        ? await block.export(page, {
            mimeType: mimeType as 'image/png',
            ...size,
            time: time ?? block.getDuration(page) / 2,
            snapshot,
          } as never)
        : await block.exportVideo(page, {
            mimeType: mimeType as 'video/mp4',
            ...size,
            snapshot,
            abortSignal: signal,
            onProgress: (_r, done, all) => onProgress?.(i, done / all),
          });
      onProgress?.(i, 1);
      await onFile(file, i, rows[i]!);
    }
  }

  private async plan(values: TemplateValues): Promise<() => void> {
    const fields = this.fields();
    const jobs: (() => void)[] = [];
    for (const [name, value] of Object.entries(values)) {
      const f =
        fields.find((x) => x.name === name) ??
        fields.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
      if (!f) {
        throw new EngineError(
          `This template has no "${name}". It has: ${fields.map((x) => x.name).join(', ') || 'nothing to fill in'}`,
        );
      }
      if (value === undefined) {
        continue;
      }
      if (f.kind === 'color') {
        const c = typeof value === 'string' ? parseColor(value) : (value as Color);
        jobs.push(() => this.engine.variable.setColor(f.variable!, c));
        continue;
      }
      if (f.kind !== 'media') {
        jobs.push(() => {
          if (f.variable) {
            this.engine.variable.setAny(f.variable, value);
          } else {
            this.setText(f.clip!, String(value ?? ''));
          }
        });
        continue;
      }
      const uri = typeof value === 'string' ? value : (value as { uri: string }).uri;
      const targets =
        f.clip !== undefined
          ? [f.clip]
          : this.engine.variable
              .findAllUses({ key: f.variable! })
              .filter((u) => u.property)
              .map((u) => this.edits.owner(u.block));
      const ready = await Promise.all(
        targets.map((id) =>
          this.prepare(
            id,
            uri,
            typeof value === 'object' && value ? (value as { kind?: string }).kind : undefined,
          ),
        ),
      );
      jobs.push(() => {
        if (f.variable) {
          this.engine.variable.setImage(f.variable, uri);
        }
        for (const go of ready) {
          go();
        }
      });
    }
    return () => {
      for (const go of jobs) {
        go();
      }
    };
  }

  private setText(id: Id, text: string): void {
    if (this.edits.captions.is(id)) {
      this.edits.captions.text(id, text);
    } else {
      this.b.replaceText(id, text);
    }
  }

  /** Another file in the same spot: same frame, same length. A video that is too short starts over. */
  async replace(id: Id, uri: string, kind?: string): Promise<void> {
    (await this.prepare(id, uri, kind))();
  }

  private async prepare(id: Id, uri: string, kind?: string): Promise<() => void> {
    const { b } = this;
    const { runtime } = this.engine;
    const was = this.mediaKind(id);
    const guess =
      kind ??
      (/\.(mp4|mov|webm|m4v|mkv)([?#]|$)/i.test(uri)
        ? 'video'
        : /\.(png|jpe?g|webp|gif|avif|svg)([?#]|$)/i.test(uri)
          ? 'image'
          : /\.(mp3|wav|m4a|aac|ogg|flac)([?#]|$)/i.test(uri)
            ? 'audio'
            : (was ?? 'image'));
    if (was === null) {
      throw new EngineError('This clip has no picture, video or sound to replace');
    }
    if ((was === 'audio') !== (guess === 'audio')) {
      throw new EngineError(was === 'audio' ? 'Only sound fits here' : 'Only a picture or a video fits here');
    }
    if (!uri) {
      throw new EngineError('There is no file to put here');
    }
    if (guess === 'image') {
      return () => {
        let f = b.getFill(id)!;
        if (was !== 'image') {
          f = b.createFill('image', true);
          this.keepLinks(id, f);
          b.setFill(id, f);
          b.setKind(id, 'image');
        }
        b.setString(f, 'fill/image/imageFileURI', uri);
        this.refit(id);
      };
    }
    const info = await runtime.probe(uri);
    const length = b.getDuration(id);
    return () => {
      let m = guess === 'audio' ? id : b.getFill(id)!;
      if (guess === 'video' && was !== 'video') {
        m = b.createFill('video', true);
        this.keepLinks(id, m);
        b.setFill(id, m);
        b.setKind(id, 'video');
      }
      b.setString(m, guess === 'audio' ? 'audio/fileURI' : 'fill/video/fileURI', uri);
      b.setDouble(m, guess === 'audio' ? 'audio/totalDuration' : 'fill/video/totalDuration', info.duration);
      if (guess === 'video') {
        b.setInt(m, 'fill/video/width', Math.round(info.width));
        b.setInt(m, 'fill/video/height', Math.round(info.height));
      }
      const speed = Math.max(0.01, b.getPlaybackSpeed(m));
      const need = length * speed;
      b.setTrimOffset(m, 0);
      b.setTrimLength(m, Math.min(need, info.duration));
      b.setLooping(m, need > info.duration + 0.05);
      b.setDuration(id, length);
      if (guess === 'video') {
        this.refit(id);
      }
    };
  }

  private keepLinks(id: Id, to: Id): void {
    const f = this.b.getFill(id);
    if (f === null) {
      return;
    }
    const { meta } = this.engine.store.get(f);
    const key = Object.entries(meta).find(([k]) => /^bind:.*fileURI$/i.test(k))?.[1];
    if (key) {
      this.engine.store.patch(to, {
        meta: {
          [this.b.getType(to).endsWith('video') ? 'bind:fill/video/fileURI' : 'bind:fill/image/imageFileURI']:
            key,
        },
      });
    }
  }

  /** Fill the frame again, from the middle. */
  private refit(id: Id): void {
    this.b.mediaChanged(this.b.getFill(id)!);
  }

  // --- bringing one in ---
  /** Start from a template, in the frame this project already has. */
  async apply(content: string): Promise<void> {
    const { scene, store } = this.engine;
    const page = scene.getCurrentPage();
    const size = page === null ? null : { width: this.b.getWidth(page), height: this.b.getHeight(page) };
    const next = await scene.parse(content);
    const mine = store.state.variables;
    next.variables = {
      ...next.variables,
      ...Object.fromEntries(
        Object.entries(mine).filter(([k, v]) => k in next.variables && typeof v === typeof next.variables[k]),
      ),
    };
    this.engine.editor.addUndoStep();
    const from = store.steps;
    store.replaceAsEdit(next);
    const p = scene.getCurrentPage()!;
    if (size && (this.b.getWidth(p) !== size.width || this.b.getHeight(p) !== size.height)) {
      this.edits.resizeFrame(size.width, size.height);
    }
    this.engine.editor.addUndoStep();
    store.squash(from);
  }

  /** Copy another project's pages into this one, unplaced. */
  private async adopt(content: string): Promise<{ pages: Id[] }> {
    const { store, scene, variable } = this.engine;
    const other: SceneState = await scene.parse(content);
    const list = Object.values(other.blocks);
    const first = store.reserveIds(list.length);
    const map = new Map(list.map((x, i) => [x.id, first + i]));
    const ref = (x: Id | null): Id | null => (x === null ? null : (map.get(x) ?? null));
    const names = new Map(list.map((x) => [x.uuid, globalThis.crypto.randomUUID() as string]));
    store.insert(
      retie(
        list.map((x) => ({
          ...x,
          id: map.get(x.id)!,
          uuid: names.get(x.uuid)!,
          parent: x.parent === other.scene ? null : ref(x.parent),
          children: x.children.map((c) => ref(c)!).filter((c) => c !== null),
          fill: ref(x.fill),
          ...(x.strokeFill != null ? { strokeFill: ref(x.strokeFill) } : {}),
          shape: ref(x.shape),
          blur: ref(x.blur),
          effects: x.effects.map((e) => ref(e)!),
          modifiers: x.modifiers.map((e) => ref(e)!),
          inAnimation: ref(x.inAnimation),
          loopAnimation: ref(x.loopAnimation),
          outAnimation: ref(x.outAnimation),
          transition: ref(x.transition),
          headTransition: ref(x.headTransition),
          tailTransition: ref(x.tailTransition),
          matte: x.matte && { ...x.matte, source: ref(x.matte.source)! },
          transformParent: ref(x.transformParent),
        })),
        names,
      ),
    );
    const old = map.get(other.scene!)!;
    store.patch(old, { children: [] });
    store.remove(old);
    for (const [k, v] of Object.entries(other.variables)) {
      if (!variable.has(k)) {
        store.patchState({ variables: { ...store.state.variables, [k]: v } });
      }
    }
    // What this project already calls by the same name wins.
    variable.spread(Object.keys(other.variables));
    return {
      pages: list.filter((x) => x.parent === other.scene && x.type === 'page').map((x) => map.get(x.id)!),
    };
  }

  /** Put a saved project into this one at a time, as one clip. Good for openers, lower thirds and end cards. */
  async insert(content: string, at = this.edits.now()): Promise<Id> {
    const { scene } = this.engine;
    const { pages } = await this.adopt(content);
    const page = pages[0];
    if (page === undefined) {
      throw new EngineError('There is nothing in that template');
    }
    for (const p of pages) {
      this.b.appendChild(scene.get()!, p);
    }
    try {
      return this.edits.sequences.insert(page, at);
    } finally {
      for (const p of pages) {
        this.b.destroy(p);
      }
    }
  }

  /** Add a saved project's timeline as another sequence. */
  async addPage(content: string, index?: number): Promise<Id> {
    const { scene } = this.engine;
    const { pages } = await this.adopt(content);
    const page = pages[0];
    if (page === undefined) {
      throw new EngineError('There is nothing in that template');
    }
    for (const p of pages.slice(1)) {
      this.b.destroy(p);
    }
    this.b.insertChild(scene.get()!, page, index ?? scene.getPages().length);
    return page;
  }
}

/** Rows from a .csv file, by the names in its first line. */
export function parseTable(text: string): Record<string, string>[] {
  const head = text.replace(/^\uFEFF/, '').split(/\r?\n/)[0] ?? '';
  const mark = ['\t', ';', ',']
    .map((c) => [head.split(c).length, c] as const)
    .sort((a, b) => b[0] - a[0])[0]![1];
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        cell += c;
      }
    } else if (c === '"' && cell === '') {
      quoted = true;
    } else if (c === mark) {
      rows[rows.length - 1]!.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') {
        i++;
      }
      rows[rows.length - 1]!.push(cell);
      cell = '';
      rows.push([]);
    } else {
      cell += c;
    }
  }
  rows[rows.length - 1]!.push(cell);
  const [names = [], ...rest] = rows
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => r.map((c) => c.trim()));
  if (!names.length || !rest.length) {
    throw new EngineError('A table needs a line of names and at least one line of values');
  }
  return rest.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? '']).filter(([n]) => n)));
}
