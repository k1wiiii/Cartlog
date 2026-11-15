import { test } from "node:test";
import assert from "node:assert/strict";
import { checkReceiptImage, detectImageType, MAX_RECEIPT_BYTES } from "./validate-image";

const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];
const WEBP = [..."RIFF"].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [..."WEBP"].map((c) => c.charCodeAt(0)));

const file = (bytes: number[] | Uint8Array, name = "receipt.jpg", type = "image/jpeg") =>
  new File([new Uint8Array(bytes)], name, { type });

test("recognises JPEG, PNG and WEBP from their bytes", () => {
  assert.equal(detectImageType(new Uint8Array(JPEG))?.mime, "image/jpeg");
  assert.equal(detectImageType(new Uint8Array(PNG))?.mime, "image/png");
  assert.equal(detectImageType(new Uint8Array(WEBP))?.mime, "image/webp");
  assert.equal(detectImageType(new Uint8Array([0x47, 0x49, 0x46, 0x38])), null); // GIF
  assert.equal(detectImageType(new Uint8Array([0x25, 0x50, 0x44, 0x46])), null); // PDF
});

test("accepts a valid photo", async () => {
  const r = await checkReceiptImage(file(PNG, "r.png", "image/png"));
  assert.equal(r.ok, true);
});

test("a fake extension or declared type doesn't fool the check", async () => {
  const html = new TextEncoder().encode("<script>alert(1)</script>");
  const r = await checkReceiptImage(file(html, "receipt.jpg", "image/jpeg"));
  assert.deepEqual(r, { ok: false, error: "Only JPEG, PNG or WEBP photos can be scanned." });
});

test("rejects missing, empty and oversized files", async () => {
  assert.equal((await checkReceiptImage(null)).ok, false);
  assert.equal((await checkReceiptImage("not a file")).ok, false);
  assert.equal((await checkReceiptImage(file([]))).ok, false);
  const big = new Uint8Array(MAX_RECEIPT_BYTES + 1);
  big.set(JPEG);
  const r = await checkReceiptImage(file(big));
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /4 MB/);
  const exact = new Uint8Array(MAX_RECEIPT_BYTES);
  exact.set(JPEG);
  assert.equal((await checkReceiptImage(file(exact))).ok, true);
});
