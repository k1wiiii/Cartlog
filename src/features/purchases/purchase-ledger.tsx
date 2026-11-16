"use client";

import { useMemo, useOptimistic, useState, useTransition } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { deletePurchase, deletePurchaseLineItem } from "./actions";
import type { LedgerPurchase } from "./queries";
import { withoutDeleted, type LedgerRemoval } from "./ledger-optimistic";
import { SortSelect } from "@/components/ui/sort-select";
import { LEDGER_SORTS, sortLedger, type LedgerSort } from "./sort";

// What's being confirmed: one item, or a whole purchase.
type Pending = LedgerRemoval & { name: string };


// The household's purchases, newest first. Tap one to see its items; each
// item has a bin button to delete it (asks first). The totals and the
// spending report are recalculated by the database, and the page refreshes
// with the new numbers.
export function PurchaseLedger({ purchases, limited }: { purchases: LedgerPurchase[]; limited: boolean }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<Pending | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [shown, showDeleted] = useOptimistic(purchases, withoutDeleted);
  const [sort, setSort] = useState<LedgerSort>("date"); // on screen only, no extra request
  const sorted = useMemo(() => sortLedger(shown, sort), [shown, sort]);
  const [, startTransition] = useTransition();

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const confirmDelete = (target: Pending) => {
    setConfirming(null);
    startTransition(async () => {
      showDeleted(target); // gone from the list at once
      const result =
        target.kind === "item"
          ? await deletePurchaseLineItem({ lineItemId: target.id })
          : await deletePurchase({ purchaseId: target.id });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
      } else if (target.kind === "purchase") {
        setMessage({ tone: "ok", text: `Deleted the purchase from ${target.name}.` });
      } else if (result.purchaseDeleted) {
        setMessage({ tone: "ok", text: `Deleted “${target.name}”. It was the only item, so the purchase was removed.` });
      } else {
        setMessage({ tone: "ok", text: `Deleted “${target.name}”. The totals are updated.` });
      }
    });
  };

  if (shown.length === 0 && !message) return null;

  return (
    <section aria-labelledby="purchases-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 id="purchases-heading" className="text-lg font-semibold text-stone-900">
          Purchases
        </h2>
        {shown.length > 1 && <SortSelect value={sort} options={LEDGER_SORTS} onChange={setSort} />}
      </div>
      {message && (
        <p
          role="status"
          className={`rounded-xl px-4 py-3 text-base ${
            message.tone === "ok" ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"
          }`}
        >
          {message.text}
        </p>
      )}

      <ul className="space-y-2">
        {sorted.map((p) => {
          const expanded = open.has(p.id);
          const label = p.store ?? "Unknown store";
          return (
            <li key={p.id} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
              <button
                type="button"
                onClick={() => toggle(p.id)}
                aria-expanded={expanded}
                aria-controls={`purchase-${p.id}`}
                className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-stone-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold text-stone-900">{label}</span>
                  <span className="block text-sm text-stone-500">
                    {formatDate(p.date)} · {p.items.length} {p.items.length === 1 ? "item" : "items"}
                  </span>
                </span>
                <span className="shrink-0 text-base font-semibold tabular-nums text-stone-900">
                  {formatCents(p.totalCents, p.currency)}
                </span>
                <ChevronDown
                  aria-hidden
                  className={`size-5 shrink-0 text-stone-400 transition-transform duration-200 ${expanded ? "rotate-180" : ""}`}
                />
              </button>

              {expanded && (
                <div id={`purchase-${p.id}`} className="border-t border-stone-100">
                  <ul className="divide-y divide-stone-100">
                    {p.items.map((item) => {
                      const asking = confirming?.kind === "item" && confirming.id === item.id;
                      return (
                        <li key={item.id} className="flex min-h-12 items-center gap-2 py-1 pr-1 pl-4">
                          {asking ? (
                            <ConfirmRow
                              text={`Delete “${item.name}”?`}
                              onConfirm={() => confirmDelete(confirming)}
                              onCancel={() => setConfirming(null)}
                            />
                          ) : (
                            <>
                              <span className="min-w-0 flex-1 truncate text-base text-stone-800">
                                {item.name}
                                {item.quantity !== "1" && <span className="text-stone-500"> × {item.quantity}</span>}
                              </span>
                              <span className="shrink-0 text-base tabular-nums text-stone-700">
                                {formatCents(item.paidCents, p.currency)}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setMessage(null);
                                  setConfirming({ kind: "item", id: item.id, name: item.name });
                                }}
                                aria-label={`Delete ${item.name}`}
                                className="flex size-11 shrink-0 items-center justify-center rounded-xl text-stone-400 hover:bg-red-50 hover:text-red-700 focus-visible:bg-red-50 focus-visible:text-red-700 disabled:opacity-40"
                              >
                                <Trash2 aria-hidden className="size-5" />
                              </button>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="flex min-h-12 items-center border-t border-stone-100 bg-stone-50 py-1 pr-1 pl-4">
                    {confirming?.kind === "purchase" && confirming.id === p.id ? (
                      <ConfirmRow
                        text="Delete the whole purchase?"
                        onConfirm={() => confirmDelete(confirming)}
                        onCancel={() => setConfirming(null)}
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setMessage(null);
                          setConfirming({ kind: "purchase", id: p.id, name: label });
                        }}
                        className="ml-auto flex min-h-11 items-center gap-2 rounded-xl px-3 text-base font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
                      >
                        <Trash2 aria-hidden className="size-5" />
                        Delete purchase
                      </button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {limited && (
        <p className="px-1 text-sm text-stone-500">Showing the newest purchases. Pick a shorter date range to see older ones.</p>
      )}
    </section>
  );
}

function ConfirmRow({ text, onConfirm, onCancel }: { text: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="flex w-full flex-wrap items-center gap-2 py-1">
      <span className="min-w-0 flex-1 text-base font-medium text-stone-900">{text}</span>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-11 rounded-xl px-3 text-base font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-white disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-11 rounded-xl bg-red-700 px-3 text-base font-semibold text-white hover:bg-red-800 disabled:opacity-60"
        >
          Delete
        </button>
      </div>
    </div>
  );
}
