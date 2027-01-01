/** The editors a suite can offer. Each is loaded when it is first opened. */
import type { Configuration } from '../../editor/api/types';
import type { Mixframe } from '../../editor/sdk';

export interface SuiteApp {
  /** Short and for good: projects are kept under it. */
  id: string;
  label: string;
  /** One line about what it is for. */
  about: string;
  /** What starts something new in it. */
  start?: string;
  /** A drawing for its card, as SVG, 320 by 180. */
  art?: string;
  /** How well this editor suits a file dropped on the front page: 0 when it can't open it. */
  suits?(file: File, text: () => Promise<string>): number | Promise<number>;
  /** Gets the editor when it is needed. */
  load(): Promise<typeof Mixframe>;
  /** What this editor needs beyond the settings of the suite. */
  config?: Configuration;
}

const endsIn = (file: File, list: string): boolean =>
  list.split(' ').includes(file.name.split('.').pop()!.toLowerCase());
const isDesign = async (text: () => Promise<string>): Promise<boolean> =>
  /"scene\/mode"\s*:\s*"Design"/.test(await text());

const clip = (x: number, y: number, w: number, color: string): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="20" rx="5" fill="var(--clip-${color})"/>`;
const VIDEO = `
${clip(28, 52, 74, 'text')}${clip(196, 52, 60, 'text')}
${clip(28, 78, 98, 'video')}${clip(130, 78, 62, 'image')}${clip(196, 78, 96, 'video')}
${clip(28, 104, 164, 'audio')}${clip(196, 104, 80, 'audio')}
<path d="M156 34v106" stroke="var(--playhead)" stroke-width="2"/><path d="M149 30h14v7l-7 7-7-7z" fill="var(--playhead)"/>`;
const IMAGE = `
<rect x="86" y="30" width="128" height="96" rx="8" fill="var(--clip-shape)" transform="rotate(-7 150 78)"/>
<g transform="rotate(4 172 92)"><rect x="104" y="42" width="136" height="102" rx="8" fill="var(--clip-image)"/><circle cx="206" cy="70" r="11" fill="#fff"/><path d="M104 122l34-36 26 26 16-14 60 40v-2a8 8 0 0 1-8 8H112a8 8 0 0 1-8-8z" fill="#fff" fill-opacity=".55"/></g>`;

/** By the names used in `use`. More follow as they are made. */
export const APPS = {
  video: {
    id: 'video',
    label: 'Video editor',
    about: 'Cut footage, add titles, color and sound',
    art: VIDEO,
    suits: async (file, text) =>
      endsIn(file, 'psd psb')
        ? 0
        : endsIn(file, 'json')
          ? (await isDesign(text))
            ? 0
            : 2
          : /^(video|audio)\//.test(file.type) ||
              endsIn(
                file,
                'mp4 mov webm mkv m4v mp3 wav m4a aac ogg flac lottie srt vtt cube xml edl otio otioz zip',
              )
            ? 2
            : +file.type.startsWith('image/'),
    load: async () => (await import('../video')).VideoEditor,
  },
  image: {
    id: 'image',
    label: 'Image editor',
    about: 'Retouch photos and make designs',
    art: IMAGE,
    suits: async (file, text) =>
      endsIn(file, 'psd psb') ||
      file.type.startsWith('image/') ||
      (endsIn(file, 'json') && (await isDesign(text)))
        ? 2
        : 0,
    load: async () => (await import('../image')).ImageEditor,
  },
} satisfies Record<string, SuiteApp>;
export type AppName = keyof typeof APPS;
/** Every editor there is. */
export const ALL_APPS = Object.keys(APPS) as AppName[];
