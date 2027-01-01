import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

/** What each layer may import. See docs/architecture.md. */
const LAYERS: Record<string, string[]> = {
  core: [],
  media: ['core'],
  ai: ['core', 'media'],
  storage: ['core'],
  scene: ['core', 'media', 'ai', 'storage'],
  render: ['core', 'media', 'scene'],
  engine: ['core', 'media', 'scene', 'render'],
  editor: ['core', 'media', 'ai', 'storage', 'scene', 'render', 'engine'],
  features: ['core', 'media', 'ai', 'storage', 'scene', 'render', 'engine', 'editor'],
};
/** Types cost nothing, so they can be left out. */
const imports = (file: string, of: 'all' | 'values' = 'all'): string[] =>
  [
    ...readFileSync(file, 'utf8')
      .replace(of === 'values' ? /import type [^;]*;/g : /$^/, '')
      .matchAll(/(?:from|import\()\s*'(\.{1,2}\/[^'?]+)/g),
  ].map(([, path]) => normalize(join(dirname(file), path!)));

describe('architecture', () => {
  it('an editor for pictures brings nothing of the timeline along', () => {
    const seen = new Set<string>();
    const follow = (path: string): void => {
      const file = [path, `${path}.ts`, `${path}/index.ts`].find(
        (p) => /\.(ts|vue)$/.test(p) && existsSync(p),
      );
      if (!file || seen.has(file)) {
        return;
      }
      seen.add(file);
      imports(file, 'values').forEach(follow);
    };
    follow('src/products/image');
    const wrong = [...seen].filter((f) =>
      /features\/(timeline|mixer|media|captions|source-monitor)\//.test(f),
    );
    expect(seen.size).toBeGreaterThan(50);
    expect(wrong).toEqual([]);
  });

  for (const [layer, allowed] of Object.entries(LAYERS)) {
    it(`${layer} only builds on ${allowed.join(', ') || 'nothing'}`, () => {
      const wrong = globSync(`src/${layer}/**/*.{ts,vue}`)
        .filter((file) => !file.includes('vendor'))
        .flatMap((file) =>
          imports(file)
            .filter((path) => ![layer, ...allowed].includes(path.split('/')[1]!))
            .map((path) => `${file} imports ${path}`),
        );
      expect(wrong).toEqual([]);
    });
  }
});
