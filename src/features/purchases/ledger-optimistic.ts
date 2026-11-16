import type { LedgerPurchase } from "./queries";

export type LedgerRemoval = { kind: "item" | "purchase"; id: string };

// The list as it will be once a delete is saved, shown straight away
// (useOptimistic). Same rules as the database, in integer cents: an item's
// paid amount comes off the total (never below zero), and a purchase whose
// last item goes is removed. If the server refuses, React puts it back.
export function withoutDeleted(list: LedgerPurchase[], removed: LedgerRemoval): LedgerPurchase[] {
  if (removed.kind === "purchase") return list.filter((p) => p.id !== removed.id);
  return list.flatMap((p) => {
    const item = p.items.find((i) => i.id === removed.id);
    if (!item) return [p];
    const items = p.items.filter((i) => i.id !== removed.id);
    if (items.length === 0) return [];
    return [{ ...p, items, totalCents: Math.max(0, p.totalCents - item.paidCents) }];
  });
}
