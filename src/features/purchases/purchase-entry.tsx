"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, CircleCheck, PencilLine } from "lucide-react";
import { PurchaseForm, type ScanIncoming } from "./purchase-form";
import { ScanPanel, type ScannedReceipt } from "@/features/receipts/scan-form";
import { prefillFromExtraction } from "@/features/receipts/prefill";
import { randomId } from "@/lib/random-id";

export type EntryMode = "scan" | "manual";

type ScanSummary = { id: string; store: string; itemCount: number; notes: string[]; photoUrl: string };

// One page for adding a purchase, by photo or by hand, or both.
//
// The purchase form (store, date, total, items) is ONE piece of state for the
// whole page. Both panels stay mounted and are only hidden, so switching
// modes never loses anything. Each scanned receipt is handed to the form as
// `incoming`, and the form ADDS its items after the ones already there
// (see merge-scan.ts): type a few items, scan a receipt, and you get both.
export function PurchaseEntry({
  today,
  currency,
  initialRequestId,
  initialMode,
  storeNames,
}: {
  today: string;
  currency: string;
  initialRequestId: string;
  initialMode: EntryMode;
  storeNames?: Promise<string[]>; // not awaited by the page: suggestions arrive when ready
}) {
  const [mode, setMode] = useState<EntryMode>(initialMode);
  const [incoming, setIncoming] = useState<ScanIncoming | undefined>(undefined);
  const [scans, setScans] = useState<ScanSummary[]>([]);
  // A new form (and request id) for each new purchase.
  const [formKey, setFormKey] = useState(0);
  const [requestId, setRequestId] = useState(initialRequestId);

  // Local photo previews: freed when the page closes or a new purchase starts.
  const previews = useRef<string[]>([]);
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  function onScanned(scan: ScannedReceipt) {
    const prefill = prefillFromExtraction(scan.extraction, today, scan.knownNames);
    const id = randomId();
    const photoUrl = URL.createObjectURL(scan.photo);
    previews.current.push(photoUrl);
    setIncoming({ id, prefill, receiptPath: scan.receiptPath });
    setScans((prev) => [
      ...prev,
      {
        id,
        store: prefill.store,
        itemCount: prefill.rows.filter((r) => r.name.trim() !== "" || r.price.trim() !== "").length,
        notes: prefill.notes,
        photoUrl,
      },
    ]);
    // Show the combined list to check and save.
    setMode("manual");
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  }

  function startAnother() {
    previews.current.splice(0).forEach((url) => URL.revokeObjectURL(url));
    setScans([]);
    setIncoming(undefined);
    setRequestId(randomId()); // a new purchase needs a new request id
    setFormKey((k) => k + 1);
    setMode(initialMode);
  }

  return (
    <div className="space-y-4">
      <ModeToggle mode={mode} onChange={setMode} />

      {/* Camera / upload. Kept mounted while hidden, so a scan in progress
          carries on if you switch to Manual Entry meanwhile. */}
      <div hidden={mode !== "scan"}>
        <ScanPanel onScanned={onScanned} />
      </div>

      <div hidden={mode !== "manual"} className="space-y-4">
        {scans.length > 0 && <ScannedReceipts scans={scans} />}
        <PurchaseForm
          key={formKey}
          today={today}
          currency={currency}
          initialRequestId={requestId}
          incoming={incoming}
          onStartAnother={startAnother}
          storeNames={storeNames}
        />
      </div>
    </div>
  );
}

function ModeToggle({ mode, onChange }: { mode: EntryMode; onChange: (mode: EntryMode) => void }) {
  const options: Array<{ value: EntryMode; label: string; Icon: typeof Camera }> = [
    { value: "scan", label: "Camera / Upload", Icon: Camera },
    { value: "manual", label: "Manual Entry", Icon: PencilLine },
  ];
  return (
    <div role="group" aria-label="How to add this purchase" className="relative grid grid-cols-2 rounded-2xl bg-stone-200/70 p-1">
      {/* The white "selected" pill slides between the two options. */}
      <span
        aria-hidden
        className={`absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-xl bg-white shadow-sm ring-1 ring-black/5 transition-transform duration-300 ease-in-out motion-reduce:transition-none ${
          mode === "manual" ? "translate-x-full" : "translate-x-0"
        }`}
      />
      {options.map(({ value, label, Icon }) => {
        const selected = mode === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(value)}
            className={`relative z-10 flex min-h-12 items-center justify-center gap-2 rounded-xl px-2 text-base font-semibold transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 ${
              selected ? "text-emerald-800" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            <Icon aria-hidden className="h-5 w-5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

// What each scan added, with its notes and a look at the photo.
function ScannedReceipts({ scans }: { scans: ScanSummary[] }) {
  return (
    <section aria-label="Scanned receipts" className="space-y-2 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
      <h2 className="text-base font-semibold text-stone-900">Check the details, then save</h2>
      <ul className="space-y-3">
        {scans.map((scan, i) => (
          <li key={scan.id} className="space-y-2">
            <p className="flex items-start gap-2 text-base text-stone-700">
              <CircleCheck aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <span>
                {scans.length > 1 ? `Receipt ${i + 1}: ` : ""}
                {scan.itemCount} {scan.itemCount === 1 ? "item" : "items"} added{scan.store ? ` from ${scan.store}` : ""}. Fix anything
                that&apos;s wrong before saving.
              </span>
            </p>
            {scan.notes.length > 0 && (
              <ul className="space-y-1 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">
                {scan.notes.map((note) => (
                  <li key={note}>⚠️ {note}</li>
                ))}
              </ul>
            )}
            <details className="rounded-xl ring-1 ring-stone-200">
              <summary className="min-h-11 cursor-pointer px-4 py-2.5 text-base font-medium text-stone-700">Show scanned receipt</summary>
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
              <img src={scan.photoUrl} alt={`Scanned receipt ${i + 1}`} className="mx-auto max-h-[70vh] w-auto rounded-b-xl" />
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
