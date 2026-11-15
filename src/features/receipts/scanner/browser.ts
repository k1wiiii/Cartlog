// Browser-only helpers for the receipt scanner: decode a photo into pixels,
// and encode the cleaned-up result as a JPEG for upload.

import type { Gray } from "./process";
import { toGray } from "./process";

const SOURCE_MAX_SIDE = 4000; // px; keeps memory sensible on phones
const PREVIEW_MAX_SIDE = 1200; // px; for showing on screen while adjusting corners
export const UPLOAD_MAX_BYTES = 3.8 * 1024 * 1024; // under Azure's 4 MB free-tier limit

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas not available");
  return { c, ctx };
}

const toBlob = (c: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode image"))), "image/jpeg", quality),
  );

// Decodes any image the browser can open (JPEG, PNG, WEBP, and HEIC on
// iPhones), applying the phone's rotation.
export async function loadPhoto(file: Blob): Promise<{ gray: Gray; previewUrl: string }> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, SOURCE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const full = canvas(width, height);
    full.ctx.drawImage(bitmap, 0, 0, width, height);
    const gray = toGray(full.ctx.getImageData(0, 0, width, height).data, width, height);

    const p = Math.min(1, PREVIEW_MAX_SIDE / Math.max(width, height));
    const preview = canvas(Math.round(width * p), Math.round(height * p));
    preview.ctx.drawImage(full.c, 0, 0, preview.c.width, preview.c.height);
    const previewUrl = URL.createObjectURL(await toBlob(preview.c, 0.8));
    return { gray, previewUrl };
  } finally {
    bitmap.close();
  }
}

// Greyscale pixels → JPEG under the upload limit (lowering quality, then size).
export async function encodeJpeg(img: Gray, maxBytes = UPLOAD_MAX_BYTES): Promise<Blob> {
  const { c, ctx } = canvas(img.width, img.height);
  const rgba = ctx.createImageData(img.width, img.height);
  for (let i = 0, j = 0; i < img.data.length; i++, j += 4) {
    const v = img.data[i];
    rgba.data[j] = v;
    rgba.data[j + 1] = v;
    rgba.data[j + 2] = v;
    rgba.data[j + 3] = 255;
  }
  ctx.putImageData(rgba, 0, 0);

  let source = c;
  for (let attempt = 0; attempt < 6; attempt++) {
    for (const quality of [0.9, 0.8]) {
      const blob = await toBlob(source, quality);
      if (blob.size <= maxBytes) return blob;
    }
    const smaller = canvas(Math.round(source.width * 0.8), Math.round(source.height * 0.8));
    smaller.ctx.drawImage(source, 0, 0, smaller.c.width, smaller.c.height);
    source = smaller.c;
  }
  throw new Error("Image too large");
}

// Lets the browser paint (e.g. a "Processing…" message) before heavy work.
export const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 30));
