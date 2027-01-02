import { defineConfig } from 'vitepress';
import pkg from '../../package.json' with { type: 'json' };

const SOURCE = 'https://github.com/mixframe-dev/mixframe';
const base = process.env['DOCS_BASE'] || '/';
/** What scripts/site.mjs has to offer. Nothing while writing with `npm run dev:docs`. */
const downloads = JSON.parse(process.env['DOCS_DOWNLOADS'] || '[]') as { target: string }[];

export default defineConfig({
  base,
  lang: 'en',
  title: 'Mixframe',
  description: 'A complete creative suite in your browser: video, images and AI.',
  lastUpdated: false,
  // An address without an ending works on every host when it is a folder.
  rewrites: { 'sdk.md': 'sdk/index.md' },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}mark.svg` }],
    ['meta', { name: 'theme-color', content: '#0f1116' }],
  ],
  vite: {
    define: { __DOWNLOADS__: JSON.stringify(downloads), __VERSION__: JSON.stringify(pkg.version) },
  },
  markdown: {
    theme: { light: 'github-light', dark: 'github-dark' },
    config(md) {
      // The guides are read on GitHub as well, where these lead to files beside them.
      md.core.ruler.push('to-source', ({ tokens }) => {
        for (const link of tokens.flatMap((t) => t.children ?? []).filter((t) => t.type === 'link_open')) {
          const to = link.attrGet('href');
          if (to?.startsWith('../')) {
            link.attrSet('href', `${SOURCE}/blob/main/${to.slice(3)}`);
          }
        }
      });
    },
  },
  themeConfig: {
    logo: '/mark.svg',
    search: { provider: 'local' },
    outline: [2, 3],
    nav: [
      {
        text: 'Products',
        items: [
          { text: 'Video Editor', link: '/video-editor/' },
          { text: 'Image Editor', link: '/image-editor/' },
          { text: 'Graphic Design', link: '/image-editor/#design' },
        ],
      },
      { text: 'AI', link: '/#ai' },
      { text: 'SDK', link: '/sdk/' },
      { text: 'Docs', link: '/start', activeMatch: '^/(?!$|sdk/|video-editor/|image-editor/)' },
      ...(downloads.length ? [{ text: 'Download', link: '/#download' }] : []),
    ],
    socialLinks: [{ icon: 'github', link: SOURCE }],
    sidebar: [
      {
        text: 'Begin',
        items: [
          { text: 'Getting started', link: '/start' },
          { text: 'The image editor', link: '/image' },
          { text: 'Several editors in one', link: '/suite' },
          { text: 'The desktop app', link: '/desktop' },
        ],
      },
      {
        text: 'Make it yours',
        items: [
          { text: 'Look, slots and panels', link: '/theming' },
          { text: 'What the interface shows', link: '/interface' },
          { text: 'Commands and plugins', link: '/plugins' },
          { text: 'Shaders', link: '/shaders' },
        ],
      },
      {
        text: 'Edit',
        items: [
          { text: 'Color, motion, sound, masks', link: '/editing' },
          { text: 'Captions and styled text', link: '/captions' },
          { text: 'Templates and variables', link: '/templates' },
          { text: 'Other editors and media', link: '/interchange' },
        ],
      },
      {
        text: 'Artificial intelligence',
        items: [
          { text: 'Connecting models', link: '/models' },
          { text: 'The assistant', link: '/assistant' },
          { text: 'Speech and voices', link: '/speech' },
          { text: 'Models without the editor', link: '/inference' },
        ],
      },
      {
        text: 'Code and servers',
        items: [
          { text: 'The document and its API', link: '/document' },
          { text: 'Projects and places', link: '/projects' },
          { text: 'Storage and your backend', link: '/backend' },
          { text: 'Exporting and rendering', link: '/rendering' },
          { text: 'How it is put together', link: '/architecture' },
          { text: 'Hosting this website', link: '/hosting' },
        ],
      },
      {
        text: 'Building Mixframe',
        items: [
          { text: 'Product vision and strategy', link: '/vision' },
          { text: 'Application portfolio', link: '/portfolio' },
          { text: 'Current architecture audit', link: '/platform-audit' },
          { text: 'Target architecture', link: '/platform-design' },
          { text: 'Technical integration strategy', link: '/integration-strategy' },
          { text: 'Implementation roadmap', link: '/platform-roadmap' },
          { text: 'Agent development handbook', link: '/agent-handbook' },
        ],
      },
    ],
    editLink: { pattern: `${SOURCE}/edit/main/docs/:path`, text: 'Improve this page' },
  },
});
