/** Just enough XML, the same in a page and on a server. */
export interface Node {
  name: string;
  attrs: Record<string, string>;
  children: Node[];
  text: string;
}
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s: string): string =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') {
      return NAMED[e] ?? all;
    }
    const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
export const escape = (s: string): string =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function parseXml(text: string): Node {
  const root: Node = { name: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  const token =
    /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^[>]|\[[\s\S]*?\])*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gi;
  let at = 0;
  for (let m = token.exec(text); m; m = token.exec(text)) {
    if (m.index !== at) {
      break;
    }
    at = token.lastIndex;
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) {
      top.text += m[1];
    } else if (m[2] !== undefined) {
      if (stack.length < 2 || top.name !== m[2]) {
        throw new Error('This XML file is damaged');
      }
      stack.pop();
    } else if (m[3] !== undefined) {
      const node: Node = {
        name: m[3],
        attrs: Object.fromEntries(
          [...m[4]!.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [
            a[1]!,
            decode(a[2] ?? a[3] ?? ''),
          ]),
        ),
        children: [],
        text: '',
      };
      top.children.push(node);
      if (!m[5]) {
        stack.push(node);
      }
    } else if (m[6] !== undefined) {
      top.text += decode(m[6]);
    }
  }
  if (at !== text.length || stack.length !== 1 || !root.children[0]) {
    throw new Error('This XML file is damaged');
  }
  return root.children[0];
}
export const kids = (n: Node | undefined, name: string): Node[] =>
  n?.children.filter((c) => c.name === name) ?? [];
export const kid = (n: Node | undefined, path: string): Node | undefined =>
  path.split('/').reduce<Node | undefined>((at, name) => at?.children.find((c) => c.name === name), n);
export const textOf = (n: Node | undefined, path?: string): string | undefined =>
  (path ? kid(n, path) : n)?.text.trim();
export const numberOf = (n: Node | undefined, path?: string): number | undefined => {
  const t = textOf(n, path);
  const v = t ? Number(t) : NaN;
  return Number.isFinite(v) ? v : undefined;
};
type Content = string | number | boolean | undefined | null | false | Tag | Content[];
export interface Tag {
  tag: string;
  attrs: Record<string, string | number>;
  content: Content[];
}
export const h = (tag: string, ...content: (Content | { $: Record<string, string | number> })[]): Tag => {
  const attrs = content.find(
    (c): c is { $: Record<string, string | number> } => !!c && typeof c === 'object' && '$' in c,
  );
  return { tag, attrs: attrs?.$ ?? {}, content: content.filter((c) => c !== attrs) as Content[] };
};
export function print(t: Tag, depth = 0): string {
  const pad = '  '.repeat(depth);
  const list = (t.content.flat(9 as 1) as Content[]).filter(
    (c) => c !== undefined && c !== null && c !== false && c !== '',
  );
  const open = `${t.tag}${Object.entries(t.attrs)
    .map(([k, v]) => ` ${k}="${escape(String(v))}"`)
    .join('')}`;
  if (!list.length) {
    return `${pad}<${open}/>`;
  }
  if (list.every((c) => typeof c !== 'object')) {
    return `${pad}<${open}>${escape(list.map((c) => (c === true ? 'TRUE' : String(c))).join(''))}</${t.tag}>`;
  }
  return `${pad}<${open}>\n${list.map((c) => print(c as Tag, depth + 1)).join('\n')}\n${pad}</${t.tag}>`;
}
