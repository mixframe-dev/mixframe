import { withBase } from 'vitepress';

export interface Download {
  target: 'macos' | 'windows' | 'linux' | 'ios';
  name: string;
  size: number;
  about: string;
  url: string;
}
declare const __DOWNLOADS__: Download[];

export const downloads = __DOWNLOADS__;
export const SYSTEMS = { macos: 'Mac', windows: 'Windows', linux: 'Linux', ios: 'iPhone and iPad' } as const;
export const NEEDS = {
  macos: 'macOS 14 with Safari 26, or newer',
  windows: 'Windows 10 or newer',
  linux: 'WebKitGTK 4.1',
  ios: 'iOS or iPadOS 26',
} as const;
export const systems = [...new Set(downloads.map((d) => d.target))];
export const linkOf = (d: Download): string => (/^https?:/.test(d.url) ? d.url : withBase(`/${d.url}`));
export const sizeOf = (d: Download): string => `${Math.max(1, Math.round(d.size / 1e6))} MB`;
