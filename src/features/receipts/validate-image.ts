// Validates an uploaded receipt photo on the server.
// The browser's file name and declared type can be faked, so the type is
// decided by the file's first bytes ("magic numbers").

import { MAX_RECEIPT_BYTES } from "@/lib/request-limits";

export { MAX_RECEIPT_BYTES }; // 4 MB

export type ReceiptImageType = { mime: "image/jpeg" | "image/png" | "image/webp"; ext: "jpg" | "png" | "webp" };

export type ImageCheck =
  | { ok: true; type: ReceiptImageType; bytes: Uint8Array }
  | { ok: false; error: string };

export function detectImageType(b: Uint8Array): ReceiptImageType | null {
  // JPEG: FF D8 FF
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= 8 && png.every((v, i) => b[i] === v)) return { mime: "image/png", ext: "png" };
  // WEBP: "RIFF" ???? "WEBP"
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

export async function checkReceiptImage(file: unknown): Promise<ImageCheck> {
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose a photo of your receipt." };
  }
  // Check the size before reading the file into memory.
  if (file.size > MAX_RECEIPT_BYTES) {
    return { ok: false, error: "That photo is larger than 4 MB. Try again with a smaller photo." };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > MAX_RECEIPT_BYTES) {
    return { ok: false, error: "That photo is larger than 4 MB. Try again with a smaller photo." };
  }
  const type = detectImageType(bytes);
  if (!type) {
    return { ok: false, error: "Only JPEG, PNG or WEBP photos can be scanned." };
  }
  return { ok: true, type, bytes };
}
