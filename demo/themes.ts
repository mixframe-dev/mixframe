import { LOOKS, type Theme } from '../src/index';

/** Looks to try from the View menu. Each one is all it takes to match a product. */
export const THEMES: { id: string; label: string; theme: Theme }[] = [
  { id: 'dark', label: 'Dark', theme: { mode: 'dark' } },
  { id: 'light', label: 'Light', theme: { mode: 'light' } },
  { id: 'premiere', label: 'Premiere Pro', theme: LOOKS.premiere },
  { id: 'final-cut', label: 'Final Cut Pro', theme: LOOKS['final-cut'] },
  { id: 'avid', label: 'Avid Media Composer', theme: LOOKS.avid },
  // What a product with a brand of its own might set: ground, type, corners, clips, and a light version to match.
  {
    id: 'brand',
    label: 'A brand of its own',
    theme: {
      mode: 'dark',
      radius: 20,
      accent: '#ff9d5c',
      font: '"Avenir Next", Avenir, "Nunito Sans", system-ui, sans-serif',
      clips: {
        video: '#3f8f7a',
        image: '#c9a24a',
        text: '#e07a5f',
        shape: '#d9688a',
        audio: '#8ab661',
        group: '#7d8f88',
      },
      dark: {
        background: '#071512',
        surface: '#10261f',
        raised: '#1d3a30',
        hover: '#2b5043',
        line: '#bfe8d626',
        text: '#fbf4e6',
        muted: '#b3c9bb',
        faint: '#8ca697',
        playhead: '#ff6f5e',
        selection: '#ffe1a8',
        timeline: '#0b1d18',
        timecode: '#ffbe8f',
      },
      light: {
        background: '#e4dcc8',
        surface: '#fffaf0',
        raised: '#f1e8d5',
        hover: '#e5d9c0',
        line: '#4a3a1c2b',
        text: '#1d2b24',
        muted: '#56665c',
        faint: '#74806f',
        accent: '#b8502a',
        playhead: '#c8402c',
        selection: '#b8502a',
      },
    },
  },
];
