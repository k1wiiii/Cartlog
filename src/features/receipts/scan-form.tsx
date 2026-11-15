"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Alert, Button, Card } from "@/components/ui";
import { PurchaseForm } from "@/features/purchases/purchase-form";
import { randomId } from "@/lib/random-id";
import { MAX_RECEIPT_BYTES } from "@/lib/request-limits";
import { scanReceipt, type ScanResult } from "./actions";
import { prefillFromExtraction } from "./prefill";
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

type Scanned = Extract<ScanResult, { ok: true }> & { requestId: string };
type Adjusting = { gray: Gray; previewUrl: string; quad: Quad; detected: boolean; fileName: string };
type Stage = "opening" | "cleaning" | "reading";

export function ScanForm({ today, currency }: { today: string; currency: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [adjusting, setAdjusting] = useState<Adjusting | null>(null);
  const [scanned, setScanned] = useState<Scanned | null>(null);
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
    setScanned(null);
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
        // A fresh request id per receipt, so retries of THIS save are safe.
        setScanned({ ...result, requestId: randomId() });
      } else {
        setError(result.error);
      }
    } catch {
      setError("Something went wrong sending the photo. Try again, or enter the purchase manually.");
    }
  }

  // Review step: the reading, pre-filled into the normal purchase form.
  if (scanned) {
    const prefill = prefillFromExtraction(scanned.extraction, today, scanned.knownNames);
    const notes = prefill.notes; // field problems are highlighted on the fields
    return (
      <div className="space-y-4">
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold text-stone-900">Check the details, then save</h2>
          <p className="text-base text-stone-600">
            We filled this in from your photo. Fix anything that&apos;s wrong before saving.
          </p>
          {notes.length > 0 && (
            <ul className="space-y-1 rounded-xl bg-amber-50 px-4 py-3 text-base text-amber-900 ring-1 ring-amber-200">
              {notes.map((note) => (
                <li key={note}>⚠️ {note}</li>
              ))}
            </ul>
          )}
          {photoUrl && (
            <details className="rounded-xl ring-1 ring-stone-200">
              <summary className="min-h-11 cursor-pointer px-4 py-2.5 text-base font-medium text-stone-700">
                Show scanned receipt
              </summary>
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
              <img src={photoUrl} alt="Your scanned receipt" className="mx-auto max-h-[70vh] w-auto rounded-b-xl" />
            </details>
          )}
          <Button type="button" variant="secondary" className="w-full" onClick={reset}>
            Scan a different photo
          </Button>
        </Card>

        <PurchaseForm
          key={scanned.receiptPath}
          today={today}
          currency={currency}
          initialRequestId={scanned.requestId}
          initial={prefill}
          imageUrl={scanned.receiptPath}
          onStartAnother={reset}
          startAnotherLabel="Scan another receipt"
        />
      </div>
    );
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
          capture="environment"
          className="sr-only"
          onChange={onPick}
        />
        <Button type="button" className="min-h-14 w-full text-lg" onClick={() => inputRef.current?.click()}>
          📷 Take or choose a photo
        </Button>
        <p className="text-center text-sm text-stone-500">
          Next, you can adjust the edges. We straighten, crop and sharpen the receipt for you.
        </p>
      </Card>

      {error && (
        <div className="space-y-3">
          <Alert tone="error">{error}</Alert>
          <Button type="button" variant="secondary" className="w-full" onClick={() => inputRef.current?.click()}>
            Try another photo
          </Button>
          <Link
            href="/purchases/new"
            className="flex min-h-12 items-center justify-center rounded-xl bg-white px-5 text-base font-semibold text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50"
          >
            Enter manually instead
          </Link>
        </div>
      )}
    </div>
  );
}
