/** Finding areas in a picture by their color, and drawing a line around them. Plain arrays, so it runs anywhere. */

/** Everything like the pixel at (x, y): joined to it, or anywhere. 255 is inside. */
export function alike(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  /** 0 to 255 for each channel. */
  tolerance: number,
  joined = true,
): Uint8Array {
  const out = new Uint8Array(width * height);
  const from = (y * width + x) * 4;
  const [r, g, b, a] = [data[from]!, data[from + 1]!, data[from + 2]!, data[from + 3]!];
  const near = (i: number): boolean => {
    const p = i * 4;
    const seen = data[p + 3]!;
    return a < 8 && seen < 8
      ? true
      : Math.abs(data[p]! - r) <= tolerance &&
          Math.abs(data[p + 1]! - g) <= tolerance &&
          Math.abs(data[p + 2]! - b) <= tolerance &&
          Math.abs(seen - a) <= tolerance;
  };
  if (!joined) {
    for (let i = 0; i < out.length; i++) {
      out[i] = near(i) ? 255 : 0;
    }
    return out;
  }
  // Whole runs at a time, which is many times quicker than pixel by pixel.
  const stack = [y * width + x];
  while (stack.length) {
    const at = stack.pop()!;
    if (out[at]) {
      continue;
    }
    const row = Math.floor(at / width) * width;
    let left = at;
    while (left > row && !out[left - 1] && near(left - 1)) {
      left--;
    }
    let up = false;
    let down = false;
    for (let i = left; i < row + width && !out[i] && near(i); i++) {
      out[i] = 255;
      const above = i - width;
      const below = i + width;
      const goUp = above >= 0 && !out[above] && near(above);
      const goDown = below < out.length && !out[below] && near(below);
      if (goUp && !up) {
        stack.push(above);
      }
      if (goDown && !down) {
        stack.push(below);
      }
      up = goUp;
      down = goDown;
    }
  }
  return out;
}

/** The edges of what is more than half inside, as an SVG path in pixels. */
export function outline(alpha: ArrayLike<number>, width: number, height: number): string {
  const inside = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && alpha[y * width + x]! > 127;
  const w = width + 1;
  /** Where the edge that starts at a corner goes; two edges can start at one. */
  const next = new Map<number, number[]>();
  const edge = (x1: number, y1: number, x2: number, y2: number): void => {
    const from = y1 * w + x1;
    const list = next.get(from);
    if (list) {
      list.push(y2 * w + x2);
    } else {
      next.set(from, [y2 * w + x2]);
    }
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside(x, y)) {
        continue;
      }
      if (!inside(x, y - 1)) {
        edge(x, y, x + 1, y);
      }
      if (!inside(x + 1, y)) {
        edge(x + 1, y, x + 1, y + 1);
      }
      if (!inside(x, y + 1)) {
        edge(x + 1, y + 1, x, y + 1);
      }
      if (!inside(x - 1, y)) {
        edge(x, y + 1, x, y);
      }
    }
  }
  let path = '';
  for (const [start] of next) {
    while (next.get(start)?.length) {
      let at = start;
      let dir = 0;
      path += `M${at % w} ${Math.floor(at / w)}`;
      do {
        const to: number = next.get(at)!.pop()!;
        if (to - at !== dir && dir !== 0) {
          path += `L${at % w} ${Math.floor(at / w)}`;
        }
        dir = to - at;
        at = to;
      } while (at !== start && next.get(at)?.length);
      path += 'Z';
    }
  }
  return path;
}
