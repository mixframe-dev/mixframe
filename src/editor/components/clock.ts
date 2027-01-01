export const two = (n: number): string => String(n).padStart(2, '0');

export const clock = (t: number, fps: number): string => {
  const f = Math.floor(t * fps + 1e-4);
  const s = Math.floor(f / fps);
  return `${two(Math.floor(s / 60))}:${two(s % 60)}:${two(Math.floor(f - s * fps))}`;
};
