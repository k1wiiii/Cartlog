"use client";

import { useCallback, useOptimistic, useState, useTransition } from "react";
import { RotateCcw } from "lucide-react";
import { Toast } from "@/components/ui";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { restoreInventoryItem, restorePurchase, type RestoreResult } from "./actions";
import type { DeletedItem, DeletedPurchase } from "./queries";

type Kind = "item" | "purchase";
type Row = { key: string; id: string; kind: Kind; title: string; detail: string };

// Deleted items and purchases, each with a Restore button. A restored row
// leaves this list at once (useOptimistic); the action refreshes the page's
// data, so Home and Spending have it back too, without a reload. If
// restoring fails, the row comes back here with a message.
export function TrashList({ items, purchases }: { items: DeletedItem[]; purchases: DeletedPurchase[] }) {
  const rows: Row[] = [
    ...items.map((i) => ({
      key: `item-${i.id}`,
      id: i.id,
      kind: "item" as const,
      title: i.name,
      detail: `Deleted ${formatDate(i.deletedAt)}`,
    })),
    ...purchases.map((p) => ({
      key: `purchase-${p.id}`,
      id: p.id,
      kind: "purchase" as const,
      title: p.store ?? "Unknown store",
      detail: `${formatCents(p.totalCents, p.currency)} · bought ${formatDate(p.date)} · deleted ${formatDate(p.deletedAt)}`,
    })),
  ];
  const [hidden, hide] = useOptimistic(new Set<string>() as ReadonlySet<string>, (s, key: string) => new Set(s).add(key));
  const [, startTransition] = useTransition();
  const [toast, setToast] = useState<{ message: string; tone: "error" | "info" } | null>(null);
  const closeToast = useCallback(() => setToast(null), []);

  function restore(row: Row) {
    startTransition(async () => {
      hide(row.key);
      let result: RestoreResult;
      try {
        result = row.kind === "item" ? await restoreInventoryItem({ itemId: row.id }) : await restorePurchase({ purchaseId: row.id });
      } catch {
        result = { ok: false, error: "We couldn't reach the server." };
      }
      setToast(
        result.ok
          ? { message: `Restored “${row.title}”.`, tone: "info" }
          : { message: `Couldn't restore “${row.title}”. ${result.error}`, tone: "error" },
      );
    });
  }

  function section(kind: Kind, heading: string, empty: string) {
    const shown = rows.filter((r) => r.kind === kind && !hidden.has(r.key));
    return (
      <section aria-labelledby={`trash-${kind}`} className="space-y-2">
        <h2 id={`trash-${kind}`} className="px-1 text-lg font-semibold text-stone-900">
          {heading}
        </h2>
        {shown.length === 0 ? (
          <p className="rounded-2xl bg-white p-4 text-base text-stone-500 ring-1 ring-black/5">{empty}</p>
        ) : (
          <ul className="divide-y divide-stone-100 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
            {shown.map((row) => (
              <li key={row.key} className="flex min-h-14 items-center gap-3 py-2 pr-2 pl-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold text-stone-900">{row.title}</span>
                  <span className="block truncate text-sm text-stone-500">{row.detail}</span>
                </span>
                <button
                  type="button"
                  onClick={() => restore(row)}
                  aria-label={`Restore ${row.title}`}
                  className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-base font-medium text-emerald-800 ring-1 ring-emerald-700/30 hover:bg-emerald-50"
                >
                  <RotateCcw aria-hidden className="size-4" />
                  Restore
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {section("item", "Inventory items", "No deleted items.")}
      {section("purchase", "Purchases", "No deleted purchases.")}
      {toast && <Toast message={toast.message} tone={toast.tone} onClose={closeToast} />}
    </div>
  );
}
