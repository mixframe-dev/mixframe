/** Sizes to start from. */
export interface PictureSize {
  id: string;
  label: string;
  width: number;
  height: number;
}
const size = (id: string, label: string, width: number, height: number): PictureSize => ({
  id,
  label,
  width,
  height,
});
export const SIZES: [string, PictureSize[]][] = [
  [
    'Social',
    [
      size('portrait-post', 'Portrait post', 1080, 1350),
      size('square-post', 'Square post', 1080, 1080),
      size('story', 'Story or reel', 1080, 1920),
      size('wide-post', 'Wide post', 1600, 900),
      size('pin', 'Pin', 1000, 1500),
      size('thumbnail', 'Video thumbnail', 1280, 720),
    ],
  ],
  [
    'Screen and print',
    [
      size('hd', 'Full HD', 1920, 1080),
      size('4k', '4K', 3840, 2160),
      size('a4', 'A4, 300 dpi', 2480, 3508),
      size('letter', 'US Letter, 300 dpi', 2550, 3300),
    ],
  ],
];
/** What a crop can be held to. */
export const RATIOS: { id: string; label: string; ratio: number | null }[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '3:2', label: '3:2', ratio: 3 / 2 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '2:3', label: '2:3', ratio: 2 / 3 },
];
