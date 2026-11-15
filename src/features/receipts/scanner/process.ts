// The receipt scanner's image processing, on raw pixels (no browser APIs), so
// the same code runs in the app and in the receipt test kit:
//   1. find the receipt's four corners in the photo
//   2. flatten (perspective-correct) and crop to just the receipt
//   3. remove shadows and uneven lighting, and boost contrast
// Output is greyscale. It is NOT turned into pure black and white: readers
// like Azure do better with soft greys than with harsh thresholding.

import { applyHomography, isConvex, orderCorners, quadArea, quadSize, rectToQuad, type Quad } from "./geometry";

export type Gray = { data: Uint8Array; width: number; height: number };

export const MAX_OUTPUT_SIDE = 4000; // px; readers accept up to 10,000

// RGBA (from a canvas or image decoder) to greyscale.
export function toGray(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Gray {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return { data, width, height };
}

// Shrinks by averaging blocks of pixels.
export function downsample(img: Gray, maxSide: number): { img: Gray; scale: number } {
  const scale = Math.max(1, Math.max(img.width, img.height) / maxSide);
  if (scale === 1) return { img, scale };
  const width = Math.max(1, Math.round(img.width / scale));
  const height = Math.max(1, Math.round(img.height / scale));
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * scale);
    const y1 = Math.min(img.height, Math.max(y0 + 1, Math.floor((y + 1) * scale)));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * scale);
      const x1 = Math.min(img.width, Math.max(x0 + 1, Math.floor((x + 1) * scale)));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += img.data[yy * img.width + xx];
      data[y * width + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { img: { data, width, height }, scale: img.width / width };
}

// Otsu's method: the brightness that best separates paper from background.
export function otsuThreshold(data: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of data) hist[v]++;
  const total = data.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const between = wB * wF * (sumB / wB - (sumAll - sumB) / wF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Finds the receipt: the largest bright area that stands out from a darker
 * background. Returns its corners in the original photo's pixels, or null
 * when it can't tell (e.g. a white receipt on a white table, or the receipt
 * already fills the photo). The person can always adjust the corners.
 */
export function findReceiptCorners(img: Gray): Quad | null {
  const { img: small, scale } = downsample(img, 400);
  const { width: w, height: h, data } = small;
  const t = otsuThreshold(data);
  // Not enough contrast between paper and background to tell them apart.
  let bright = 0;
  for (const v of data) if (v > t) bright++;
  if (bright < w * h * 0.05 || bright > w * h * 0.92) return null;

  // Largest connected bright region (4-neighbour flood fill).
  const label = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  let bestSize = 0;
  let bestLabel = -1;
  let next = 0;
  for (let start = 0; start < w * h; start++) {
    if (data[start] <= t || label[start] !== -1) continue;
    let top = 0;
    let size = 0;
    stack[top++] = start;
    label[start] = next;
    while (top > 0) {
      const p = stack[--top];
      size++;
      const x = p % w;
      const y = (p - x) / w;
      const neighbours = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of neighbours) {
        if (q >= 0 && label[q] === -1 && data[q] > t) {
          label[q] = next;
          stack[top++] = q;
        }
      }
    }
    if (size > bestSize) {
      bestSize = size;
      bestLabel = next;
    }
    next++;
  }
  if (bestSize < w * h * 0.05) return null;

  // Its extreme points: smallest/largest x+y and x-y are the four corners of
  // a roughly upright rectangle.
  let tl = { x: 0, y: 0, s: Infinity };
  let br = { x: 0, y: 0, s: -Infinity };
  let tr = { x: 0, y: 0, s: -Infinity };
  let bl = { x: 0, y: 0, s: Infinity };
  for (let p = 0; p < w * h; p++) {
    if (label[p] !== bestLabel) continue;
    const x = p % w;
    const y = (p - x) / w;
    if (x + y < tl.s) tl = { x, y, s: x + y };
    if (x + y > br.s) br = { x, y, s: x + y };
    if (x - y > tr.s) tr = { x, y, s: x - y };
    if (x - y < bl.s) bl = { x, y, s: x - y };
  }
  // Back to full-size pixels, nudged slightly outwards so edges aren't cut.
  const cx = (tl.x + tr.x + br.x + bl.x) / 4;
  const cy = (tl.y + tr.y + br.y + bl.y) / 4;
  const out = (p: { x: number; y: number }) => ({
    x: Math.min(img.width, Math.max(0, (p.x + Math.sign(p.x - cx) * 1.5 + 0.5) * scale)),
    y: Math.min(img.height, Math.max(0, (p.y + Math.sign(p.y - cy) * 1.5 + 0.5) * scale)),
  });
  const quad = orderCorners([out(tl), out(tr), out(br), out(bl)]);
  if (!isConvex(quad) || quadArea(quad) < img.width * img.height * 0.05) return null;
  return quad;
}

export const fullFrame = (width: number, height: number): Quad => [
  { x: 0, y: 0 },
  { x: width, y: 0 },
  { x: width, y: height },
  { x: 0, y: height },
];

// Flattens the quad into an upright rectangle (bilinear sampling).
export function flatten(img: Gray, quad: Quad, maxSide = MAX_OUTPUT_SIDE): Gray {
  const size = quadSize(quad);
  const s = Math.min(1, maxSide / Math.max(size.width, size.height));
  const width = Math.max(1, Math.round(size.width * s));
  const height = Math.max(1, Math.round(size.height * s));
  const H = rectToQuad(width, height, quad);
  const out = new Uint8Array(width * height);
  const { data: src, width: sw, height: sh } = img;
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const p = applyHomography(H, u + 0.5, v + 0.5);
      const x = Math.min(sw - 1.001, Math.max(0, p.x - 0.5));
      const y = Math.min(sh - 1.001, Math.max(0, p.y - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const i = y0 * sw + x0;
      const top = src[i] + (src[i + 1] - src[i]) * fx;
      const bottom = src[i + sw] + (src[i + sw + 1] - src[i + sw]) * fx;
      out[v * width + u] = top + (bottom - top) * fy;
    }
  }
  return { data: out, width, height };
}

/**
 * Evens out lighting and boosts contrast: estimates the paper's brightness
 * in each area (a bright percentile per block, smoothed), divides it out so
 * shadows and gradients disappear, then stretches the result.
 */
export function cleanUp(img: Gray): Gray {
  const { width, height, data } = img;
  const block = Math.max(8, Math.round(Math.max(width, height) / 32));
  const gw = Math.ceil(width / block);
  const gh = Math.ceil(height / block);
  const grid = new Float32Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gw; bx++) {
      hist.fill(0);
      let n = 0;
      for (let y = by * block; y < Math.min(height, (by + 1) * block); y++) {
        for (let x = bx * block; x < Math.min(width, (bx + 1) * block); x++) {
          hist[data[y * width + x]]++;
          n++;
        }
      }
      // 90th percentile: the paper, ignoring dark text.
      let seen = 0;
      let v = 255;
      for (let i = 0; i < 256; i++) {
        seen += hist[i];
        if (seen >= n * 0.9) {
          v = i;
          break;
        }
      }
      grid[by * gw + bx] = Math.max(v, 24);
    }
  }
  // Smooth the grid so block edges don't show.
  const smooth = new Float32Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      let s = 0;
      let c = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
          s += grid[yy * gw + xx];
          c++;
        }
      }
      smooth[y * gw + x] = s / c;
    }
  }

  // Divide each pixel by the (bilinearly interpolated) paper brightness.
  const out = new Uint8Array(width * height);
  const histOut = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    const gy = Math.min(gh - 1.001, Math.max(0, (y + 0.5) / block - 0.5));
    const y0 = Math.floor(gy);
    const fy = gy - y0;
    const y1 = Math.min(gh - 1, y0 + 1);
    for (let x = 0; x < width; x++) {
      const gx = Math.min(gw - 1.001, Math.max(0, (x + 0.5) / block - 0.5));
      const x0 = Math.floor(gx);
      const fx = gx - x0;
      const x1 = Math.min(gw - 1, x0 + 1);
      const a = smooth[y0 * gw + x0] + (smooth[y0 * gw + x1] - smooth[y0 * gw + x0]) * fx;
      const b = smooth[y1 * gw + x0] + (smooth[y1 * gw + x1] - smooth[y1 * gw + x0]) * fx;
      const bg = a + (b - a) * fy;
      const v = Math.min(255, (data[y * width + x] * 255) / bg);
      out[y * width + x] = v;
      histOut[out[y * width + x]]++;
    }
  }

  // Stretch: the darkest 1% becomes black; paper stays white.
  let seen = 0;
  let low = 0;
  for (let i = 0; i < 256; i++) {
    seen += histOut[i];
    if (seen >= out.length * 0.01) {
      low = i;
      break;
    }
  }
  low = Math.min(low, 160);
  const range = 255 - low;
  for (let i = 0; i < out.length; i++) {
    const v = ((out[i] - low) * 255) / range;
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return { data: out, width, height };
}

// The whole pipeline: corners (detected, given, or the full photo) → flat,
// cropped, cleaned greyscale image.
export function scanReceipt(img: Gray, corners?: Quad | null): Gray {
  return cleanUp(flatten(img, corners ?? findReceiptCorners(img) ?? fullFrame(img.width, img.height)));
}
