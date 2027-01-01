import type { Mixframe } from '../../editor/sdk';

/** Where files that people add go. */
export function addUploadSources(sdk: Mixframe): void {
  const { asset: assets } = sdk.engine;
  const { media } = sdk.product;
  for (const [id, types] of Object.entries({
    'ly.img.video.upload': ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska'],
    'ly.img.image.upload': [
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'image/svg+xml',
      'image/avif',
    ],
    'ly.img.audio.upload': [
      'audio/mpeg',
      'audio/mp4',
      'audio/x-m4a',
      'audio/wav',
      'audio/ogg',
      'audio/aac',
      'audio/flac',
    ],
  })) {
    const kind = id.split('.')[2] as 'image';
    if ((!media || media.includes(kind)) && !assets.findAllSources().includes(id)) {
      assets.addLocalSource(id, types);
    }
  }
}
