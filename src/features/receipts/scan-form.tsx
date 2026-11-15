"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Alert, Button, Card } from "@/components/ui";
import { MAX_RECEIPT_BYTES } from "@/lib/request-limits";
import { scanReceipt, type ScanResult } from "./actions";
import { CornerEditor } from "./scanner/corner-editor";
import { encodeJpeg, loadPhoto, nextFrame } from "./scanner/browser";
import { findReceiptCorners, fullFrame, scanReceipt as cleanUpReceipt, type Gray } from "./scanner/process";
import type { Quad } from "./scanner/geometry";

const MAX_BYTES = MAX_RECEIPT_BYTES; // 4 MB, the same limit the server checks
const FALLBACK_MAX_SIDE = 2000;
const SERVER_TYPES = ["image/jpeg", "image/png", "image/webp"];

// Used only if the scanner can't open the photo: shrink and convert it the
// simple way. The server still checks the real type and size itself.
async function simplePhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, FALLBACK_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob ?? file;
  } catch {
    return file;
  }
}

// A receipt that was read: what the reader found, plus the cleaned-up photo
// (for a local preview; the server already has its own copy at receiptPath).
export type ScannedReceipt = Extract<ScanResult, { ok: true }> & { photo: Blob };
type Adjusting = { gray: Gray; previewUrl: string; quad: Quad; detected: boolean; fileName: string };
type Stage = "opening" | "cleaning" | "reading";

// Camera / upload: take or choose a photo, adjust its edges, clean it up and
// read it. When it's read, onScanned gets the result and this goes back to
// "take a photo", ready for another receipt. The items themselves are
// reviewed and saved in the purchase form (see PurchaseEntry).
export function ScanPanel({ onScanned }: { onScanned: (scan: ScannedReceipt) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [adjusting, setAdjusting] = useState<Adjusting | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null); // the cleaned image, local only
  const [stage, setStage] = useState<Stage>("opening");
  const [seconds, setSeconds] = useState(0);

  // Free local image previews when they're replaced or the page closes.
  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl]);
  const previewUrl = adjusting?.previewUrl;
  useEffect(() => () => void (previewUrl && URL.revokeObjectURL(previewUrl)), [previewUrl]);

  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [pending]);

  function reset() {
    setAdjusting(null);
    setError(null);
    setPhotoUrl(null);
  }

  // 1. Photo picked: open it and look for the receipt's edges.
  function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // allow picking the same file again
    if (!file || pending) return;
    reset();
    setSeconds(0);
    // Set outside the transition: updates inside it only show when it ends.
    setStage("opening");
    startTransition(async () => {
      await nextFrame();
      try {
        const { gray, previewUrl } = await loadPhoto(file);
        const found = findReceiptCorners(gray);
        setAdjusting({
          gray,
          previewUrl,
          quad: found ?? fullFrame(gray.width, gray.height),
          detected: found !== null,
          fileName: file.name,
        });
      } catch {
        // This browser can't open it for scanning: send it as it is.
        const photo = await simplePhoto(file);
        await upload(photo, file.name);
      }
    });
  }

  // 2. Corners confirmed: flatten, crop and clean up, then read.
  function onConfirm(quad: Quad) {
    const current = adjusting;
    if (!current || pending) return;
    setSeconds(0);
    setStage("cleaning");
    startTransition(async () => {
      await nextFrame();
      let photo: Blob;
      try {
        photo = await encodeJpeg(cleanUpReceipt(current.gray, quad));
      } catch {
        setError("We couldn't process this photo. Try another photo, or enter the purchase manually.");
        setAdjusting(null);
        return;
      }
      setAdjusting(null);
      await upload(photo, current.fileName);
    });
  }

  // 3. Upload and read (runs inside the transitions above).
  async function upload(photo: Blob, fileName: string) {
    if (!SERVER_TYPES.includes(photo.type)) {
      setError("This type of image can't be scanned. Please use a JPEG, PNG or WEBP photo, or enter the purchase manually.");
      return;
    }
    if (photo.size > MAX_BYTES) {
      setError("That photo is larger than 4 MB. Try a smaller photo, or enter the purchase manually.");
      return;
    }
    setPhotoUrl(URL.createObjectURL(photo));
    setStage("reading");
    setSeconds(0);
    const formData = new FormData();
    formData.append("receipt", photo, fileName.replace(/\.\w+$/, "") + ".jpg");
    try {
      const result = await scanReceipt(formData);
      if (result.ok) {
        onScanned({ ...result, photo });
        setPhotoUrl(null); // ready for the next photo
      } else {
        setError(result.error);
      }
    } catch {
      setError("Something went wrong sending the photo. Try again, or enter the purchase manually.");
    }
  }

  // Working: opening, cleaning up, or uploading and reading.
  if (pending) {
    const message =
      stage === "opening"
        ? "Opening photo…"
        : stage === "cleaning"
          ? "Straightening and cleaning up…"
          : seconds < 4
            ? "Uploading…"
            : seconds < 25
              ? "Reading your receipt…"
              : "Still reading. Long receipts can take up to a minute…";
    return (
      <Card className="space-y-4 text-center">
        <div className="relative mx-auto w-full max-w-xs overflow-hidden rounded-xl bg-stone-100">
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- local blob preview
            <img src={photoUrl} alt="" className="max-h-80 w-full object-contain opacity-70" />
          ) : (
            <div className="h-48" />
          )}
          <div className="absolute inset-0 flex items-center justify-center">
            <span aria-hidden className="h-14 w-14 animate-spin rounded-full border-4 border-emerald-700/25 border-t-emerald-700" />
          </div>
        </div>
        <div role="status" aria-live="polite" className="space-y-1">
          <p className="text-lg font-semibold text-stone-900">{message}</p>
          {stage === "reading" ? <p className="text-base text-stone-500">{seconds}s · usually under 10 seconds</p> : null}
        </div>
        <p className="text-sm text-stone-500">Keep this screen open.</p>
      </Card>
    );
  }

  // Adjust the receipt's corners.
  if (adjusting) {
    return (
      <Card>
        <CornerEditor
          key={adjusting.previewUrl}
          previewUrl={adjusting.previewUrl}
          width={adjusting.gray.width}
          height={adjusting.gray.height}
          initial={adjusting.quad}
          detected={adjusting.detected}
          onConfirm={onConfirm}
          onRetake={() => {
            reset();
            inputRef.current?.click();
          }}
        />
      </Card>
    );
  }

  // Capture.
  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div aria-hidden className="text-center text-5xl">🧾</div>
        <ul className="space-y-1 text-base text-stone-700">
          <li>• Lay the receipt flat on a <strong>dark</strong> surface</li>
          <li>• Good light, no shadow from your phone</li>
          <li>• All four edges in the photo</li>
        </ul>
        <input
          ref={inputRef}
          type="file"
          name="receipt"
          accept="image/*"
          // No `capture` attribute: phones then offer both "Take photo" and
          // the photo library / camera roll, instead of forcing the camera.
          className="sr-only"
          onChange={onPick}
        />
        <Button type="button" className="min-h-14 w-full text-lg" onClick={() => inputRef.current?.click()}>
          📷 Take or choose a photo
        </Button>
        <p className="text-center text-sm text-stone-500">
          Next, you can adjust the edges. We straighten, crop and sharpen the receipt for you.
          {" "}Items you&apos;ve already entered are kept; the receipt&apos;s items are added after them.
        </p>
      </Card>

      {error && (
        <div className="space-y-3">
          <Alert tone="error">{error}</Alert>
          <Button type="button" variant="secondary" className="w-full" onClick={() => inputRef.current?.click()}>
            Try another photo
          </Button>
        </div>
      )}
    </div>
  );
}
