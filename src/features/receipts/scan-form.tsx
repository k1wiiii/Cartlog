"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Alert, Button, Card } from "@/components/ui";
import { PurchaseForm } from "@/features/purchases/purchase-form";
import { randomId } from "@/lib/random-id";
import { scanReceipt, type ScanResult } from "./actions";
import { prefillFromExtraction } from "./prefill";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_SIDE = 2000; // px: plenty for reading text, and keeps uploads small
const SERVER_TYPES = ["image/jpeg", "image/png", "image/webp"];

// The picker accepts any image. Before uploading, the browser converts it:
// - photos in other formats (e.g. iPhone HEIC) become JPEG, when the browser
//   can open them;
// - big phone photos (often 3–10 MB) are shrunk so the upload is quick.
// The server still checks the real type and size itself.
async function preparePhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const supported = SERVER_TYPES.includes(file.type);
    if (supported && scale === 1 && file.size <= 1.5 * 1024 * 1024) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob && (!supported || blob.size < file.size) ? blob : file;
  } catch {
    return file; // couldn't decode here; let the server decide
  }
}

type Scanned = Extract<ScanResult, { ok: true }> & { requestId: string };

export function ScanForm({ today, currency }: { today: string; currency: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [scanned, setScanned] = useState<Scanned | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null); // local preview only

  // Free the local preview when it's replaced or the page closes.
  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl]);

  function reset() {
    setScanned(null);
    setError(null);
    setPhotoUrl(null);
  }

  // Loading progress: which step we're on, and how long it's taking.
  const [stage, setStage] = useState<"preparing" | "reading">("preparing");
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [pending]);

  function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ""; // allow picking the same file again
    if (!file || pending) return;
    reset();
    setSeconds(0);

    startTransition(async () => {
      setStage("preparing");
      const photo = await preparePhoto(file);
      if (!SERVER_TYPES.includes(photo.type)) {
        setError("This type of image can't be scanned. Please use a JPEG, PNG or WEBP photo, or enter the purchase manually.");
        return;
      }
      if (photo.size > MAX_BYTES) {
        setError("That photo is larger than 5 MB. Try a smaller photo, or enter the purchase manually.");
        return;
      }
      setPhotoUrl(URL.createObjectURL(photo));
      setStage("reading");
      const formData = new FormData();
      formData.append("receipt", photo, file.name);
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
    });
  }

  // Review step: the AI's reading, pre-filled into the normal purchase form.
  if (scanned) {
    const prefill = prefillFromExtraction(scanned.extraction, today);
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
                Show receipt photo
              </summary>
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
              <img src={photoUrl} alt="Your receipt" className="mx-auto max-h-[70vh] w-auto rounded-b-xl" />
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

  // Loading: the photo with a progress overlay.
  if (pending) {
    const message =
      stage === "preparing"
        ? "Preparing photo…"
        : seconds < 5
          ? "Uploading…"
          : seconds < 25
            ? "Reading your receipt…"
            : "Still reading. Long receipts can take up to a minute…";
    return (
      <Card className="space-y-4 text-center">
        <div className="relative mx-auto w-full max-w-xs overflow-hidden rounded-xl bg-stone-100">
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- local blob preview
            <img src={photoUrl} alt="" className="max-h-80 w-full object-contain opacity-60" />
          ) : (
            <div className="h-48" />
          )}
          <div className="absolute inset-0 flex items-center justify-center">
            <span aria-hidden className="h-14 w-14 animate-spin rounded-full border-4 border-emerald-700/25 border-t-emerald-700" />
          </div>
        </div>
        <div role="status" aria-live="polite" className="space-y-1">
          <p className="text-lg font-semibold text-stone-900">{message}</p>
          {stage === "reading" ? <p className="text-base text-stone-500">{seconds}s · usually 10–20 seconds</p> : null}
        </div>
        <p className="text-sm text-stone-500">Keep this screen open.</p>
      </Card>
    );
  }

  // Capture.
  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div aria-hidden className="text-center text-5xl">🧾</div>
        <p className="text-base text-stone-700">
          Take a clear photo of the whole receipt: flat, in good light, with all four edges showing.
        </p>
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
        <p className="text-center text-sm text-stone-500">Big photos are resized for you before uploading.</p>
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
