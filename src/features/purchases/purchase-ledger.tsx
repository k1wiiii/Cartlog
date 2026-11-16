"use client";

import { useMemo, useOptimistic, useState, useTransition } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { deletePurchase, deletePurchaseLineItem } from "./actions";
import type { LedgerPurchase } from "./queries";
import { withoutDeleted, type LedgerRemoval } from "./ledger-optimistic";
import { SortSelect } from "@/components/ui/sort-select";
import { Dialog } from "@/components/ui/dialog";
import { LEDGER_SORTS, sortLedger, type LedgerSort } from "./sort";

// What's being confirmed: one item, or a whole purchase.
type Pending = LedgerRemoval & { name: string };


// The household's purchases, newest first. Tap one to see its items; each
// item has a bin button to delete it (asks first). The totals and the
// spending report are recalculated by the database, and the page refreshes
// with the new numbers.
export function PurchaseLedger({ purchases, limited }: { purchases: LedgerPurchase[]; limited: boolean }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<Pending | null>(null); // one item (asked inline)
  const [deleting, setDeleting] = useState<LedgerPurchase | null>(null); // a whole purchase (asked in a dialog)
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

  const confirmDelete = (target: Pending, alsoDeleteInventory = false) => {
    setConfirming(null);
    setDeleting(null);
    startTransition(async () => {
      showDeleted(target); // gone from the list at once
      const result =
        target.kind === "item"
          ? await deletePurchaseLineItem({ lineItemId: target.id })
          : await deletePurchase({ purchaseId: target.id, ...(alsoDeleteInventory ? { alsoDeleteInventory: true } : {}) });
      if (!result.ok) {
        setMessage({ tone: "error", text: result.error });
      } else if (target.kind === "purchase") {
        const removed = result.inventoryRemoved ?? 0;
        setMessage({
          tone: "ok",
          text:
            `Deleted the purchase from ${target.name}.` +
            (removed > 0 ? ` ${removed} ${removed === 1 ? "item was" : "items were"} removed from your inventory.` : ""),
        });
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
                    <button
                      type="button"
                      onClick={() => {
                        setMessage(null);
                        setConfirming(null);
                        setDeleting(p);
                      }}
                      aria-haspopup="dialog"
                      className="ml-auto flex min-h-11 items-center gap-2 rounded-xl px-3 text-base font-medium text-red-700 hover:bg-red-50 disabled:opacity-40"
                    >
                      <Trash2 aria-hidden className="size-5" />
                      Delete purchase
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <DeletePurchaseDialog
        purchase={deleting}
        onClose={() => setDeleting(null)}
        onConfirm={(purchase, alsoDeleteInventory) =>
          confirmDelete({ kind: "purchase", id: purchase.id, name: purchase.store ?? "Unknown store" }, alsoDeleteInventory)
        }
      />
      {limited && (
        <p className="px-1 text-sm text-stone-500">Showing the newest purchases. Pick a shorter date range to see older ones.</p>
      )}
    </section>
  );
}

// "Delete this purchase record?", with the option to also remove the items
// it put into the inventory. Only items it added (and nothing bought again
// since) can go; when there are none, the option is shown but off, with why.
function DeletePurchaseDialog({
  purchase,
  onClose,
  onConfirm,
}: {
  purchase: LedgerPurchase | null;
  onClose: () => void;
  onConfirm: (purchase: LedgerPurchase, alsoDeleteInventory: boolean) => void;
}) {
  const [alsoInventory, setAlsoInventory] = useState(false);
  // Unticked every time the dialog opens; the last purchase is kept while it
  // closes (React's pattern for adjusting state when a prop changes).
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [last, setLast] = useState<LedgerPurchase | null>(purchase);
  if ((purchase?.id ?? null) !== openFor) {
    setOpenFor(purchase?.id ?? null);
    if (purchase) {
      setLast(purchase);
      setAlsoInventory(false);
    }
  }
  const p = purchase ?? last;
  const added = p?.addedItems ?? [];
  const checkboxId = "delete-purchase-also-inventory";

  return (
    <Dialog
      open={purchase !== null}
      onClose={onClose}
      title="Delete this purchase record?"
      description={
        p ? `${p.store ?? "Unknown store"} · ${formatDate(p.date)} · ${formatCents(p.totalCents, p.currency)}` : undefined
      }
    >
      <p className="text-base text-stone-700">
        It leaves the ledger and the spending report. You can restore it from Recently deleted.
      </p>

      <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
        <label
          htmlFor={checkboxId}
          className={`flex min-h-11 items-start gap-3 ${added.length > 0 ? "cursor-pointer" : "cursor-not-allowed opacity-60"}`}
        >
          <input
            id={checkboxId}
            type="checkbox"
            checked={alsoInventory}
            disabled={added.length === 0}
            onChange={(e) => setAlsoInventory(e.target.checked)}
            aria-describedby={`${checkboxId}-detail`}
            className="mt-0.5 size-6 shrink-0 accent-red-700"
          />
          <span className="text-base font-medium text-stone-900">Also remove these items from my current inventory.</span>
        </label>
        <div id={`${checkboxId}-detail`} className="mt-2 pl-9 text-sm text-stone-600">
          {added.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Items that would be removed">
              {added.map((name) => (
                <li key={name} className="rounded-lg bg-white px-2 py-0.5 text-stone-800 ring-1 ring-stone-200">
                  {name}
                </li>
              ))}
            </ul>
          ) : (
            <p>
              Nothing to remove: its items were already in your inventory, have been bought again since, or were saved
              before this option existed.
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onClose}
          className="min-h-12 rounded-xl px-4 text-base font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-stone-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => p && onConfirm(p, alsoInventory && added.length > 0)}
          className="min-h-12 rounded-xl bg-red-700 px-4 text-base font-semibold text-white hover:bg-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-700 focus-visible:ring-offset-2"
        >
          {alsoInventory ? `Delete purchase and ${added.length} ${added.length === 1 ? "item" : "items"}` : "Delete purchase"}
        </button>
      </div>
    </Dialog>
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
