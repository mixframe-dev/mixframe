/** Covering a spot with a part of the picture that fits there, in the light and color of its surroundings. */

export interface Patch {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Changes `picture` where `spot` (0 to 255) is not 0. The replacement is the nearby part whose rim is
 * most like the rim of the spot; what still differs along the rim is then spread smoothly over the inside.
 */
export function heal(picture: Patch, spot: Uint8Array): void {
  const { data, width, height } = picture;
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (spot[y * width + x]) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
  }
  if (x1 < 0) {
    return;
  }
  const RIM = 3;
  x0 = Math.max(0, x0 - RIM);
  y0 = Math.max(0, y0 - RIM);
  x1 = Math.min(width - 1, x1 + RIM);
  y1 = Math.min(height - 1, y1 + RIM);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  // The rim: outside the spot, but close to it.
  const rim: number[] = [];
  const close = (x: number, y: number): boolean => {
    for (let dy = -RIM; dy <= RIM; dy++) {
      for (let dx = -RIM; dx <= RIM; dx++) {
        const [a, b] = [x + dx, y + dy];
        if (a >= 0 && b >= 0 && a < width && b < height && spot[b * width + a]) {
          return true;
        }
      }
    }
    return false;
  };
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (!spot[i] && data[i * 4 + 3]! > 250 && close(x, y)) {
        rim.push(i);
      }
    }
  }
  if (!rim.length) {
    return;
  }
  const inside: number[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (spot[y * width + x]) {
        inside.push(y * width + x);
      }
    }
  }
  const [rimStep, inStep] = [Math.ceil(rim.length / 240), Math.ceil(inside.length / 120)];
  let best = { cost: Infinity, dx: 0, dy: 0 };
  const step = Math.max(1, Math.round(Math.min(w, h) / 12));
  const reach = (n: number): number => Math.round(n * 2.6) + 24;
  const cost = (dx: number, dy: number): number => {
    if (x0 + dx < 0 || y0 + dy < 0 || x1 + dx >= width || y1 + dy >= height) {
      return Infinity;
    }
    const shift = dy * width + dx;
    for (let k = 0; k < inside.length; k += inStep) {
      const from = inside[k]! + shift;
      if (spot[from] || data[from * 4 + 3]! < 250) {
        return Infinity;
      }
    }
    let sum = 0;
    let n = 0;
    for (let k = 0; k < rim.length; k += rimStep) {
      const p = rim[k]! * 4;
      const q = p + shift * 4;
      for (let c = 0; c < 3; c++) {
        sum += (data[p + c]! - data[q + c]!) ** 2;
      }
      n++;
    }
    // Close by is likelier to belong together.
    return (sum / n) * (1 + 0.15 * (Math.hypot(dx, dy) / Math.max(w, h)));
  };
  const look = (cx: number, cy: number, rx: number, ry: number, by: number): void => {
    for (let dy = cy - ry; dy <= cy + ry; dy += by) {
      for (let dx = cx - rx; dx <= cx + rx; dx += by) {
        const now = cost(dx, dy);
        if (now < best.cost) {
          best = { cost: now, dx, dy };
        }
      }
    }
  };
  look(0, 0, reach(w), reach(h), Math.max(step, Math.round((reach(w) + reach(h)) / 45)));
  if (best.cost < Infinity) {
    for (let by = step; by >= 1; by = by === 1 ? 0 : Math.floor(by / 2)) {
      look(best.dx, best.dy, by * 2, by * 2, by);
    }
  }
  const found = best.cost < Infinity;
  const shift = found ? best.dy * width + best.dx : 0;

  // What differs along the rim, spread over the inside.
  const lack = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  const known = new Float32Array(w * h);
  for (const i of rim) {
    const k = (Math.floor(i / width) - y0) * w + ((i % width) - x0);
    const beyond = found && spot[i + shift];
    if (beyond) {
      continue;
    }
    known[k] = 1;
    for (let c = 0; c < 3; c++) {
      lack[c]![k] = data[i * 4 + c]! - (found ? data[(i + shift) * 4 + c]! : 0);
    }
  }
  spread(lack, known, w, h);
  const before = data.slice();
  for (const i of inside) {
    const k = (Math.floor(i / width) - y0) * w + ((i % width) - x0);
    const much = spot[i]! / 255;
    for (let c = 0; c < 3; c++) {
      const cover = (found ? before[(i + shift) * 4 + c]! : 0) + lack[c]![k]!;
      data[i * 4 + c] = before[i * 4 + c]! * (1 - much) + cover * much;
    }
  }
}

/** Fills in where nothing is known from what is around it: averages of averages, then back. */
function spread(values: Float32Array[], known: Float32Array, w: number, h: number): void {
  if (w <= 2 && h <= 2) {
    let sum = 0;
    known.forEach((k) => (sum += k));
    for (const v of values) {
      let mean = 0;
      v.forEach((x, i) => (mean += x * known[i]!));
      mean /= sum || 1;
      v.forEach((x, i) => (v[i] = x * known[i]! + mean * (1 - known[i]!)));
    }
    return;
  }
  const [hw, hh] = [Math.ceil(w / 2), Math.ceil(h / 2)];
  const small = values.map(() => new Float32Array(hw * hh));
  const weight = new Float32Array(hw * hh);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const k = (y >> 1) * hw + (x >> 1);
      weight[k]! += known[i]!;
      values.forEach((v, c) => (small[c]![k]! += v[i]! * known[i]!));
    }
  }
  for (let k = 0; k < weight.length; k++) {
    if (weight[k]) {
      small.forEach((s) => (s[k]! /= weight[k]!));
      weight[k] = Math.min(1, weight[k]!);
    }
  }
  spread(small, weight, hw, hh);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (known[i]! >= 1) {
        continue;
      }
      const fx = Math.max(0, Math.min(hw - 1, (x - 0.5) / 2));
      const fy = Math.max(0, Math.min(hh - 1, (y - 0.5) / 2));
      const [ax, ay] = [Math.floor(fx), Math.floor(fy)];
      const [bx, by] = [Math.min(hw - 1, ax + 1), Math.min(hh - 1, ay + 1)];
      const [tx, ty] = [fx - ax, fy - ay];
      values.forEach((v, c) => {
        const s = small[c]!;
        const up = s[ay * hw + ax]! * (1 - tx) + s[ay * hw + bx]! * tx;
        const down = s[by * hw + ax]! * (1 - tx) + s[by * hw + bx]! * tx;
        v[i] = v[i]! * known[i]! + (up * (1 - ty) + down * ty) * (1 - known[i]!);
      });
    }
  }
}
