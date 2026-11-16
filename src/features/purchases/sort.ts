import type { LedgerPurchase } from "./queries";

// Ways to sort the purchase ledger on screen (in the browser only).
// "date" is the order it's loaded in: newest purchase date first.
export const LEDGER_SORTS = [
  { value: "date", label: "Newest" },
  { value: "date-asc", label: "Oldest" },
  { value: "cost-desc", label: "Cost: high to low" },
  { value: "cost-asc", label: "Cost: low to high" },
  { value: "store", label: "Store A to Z" },
  { value: "added", label: "Date added" },
] as const;
export type LedgerSort = (typeof LEDGER_SORTS)[number]["value"];

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
// Newest purchase date first, then the most recently saved.
const newest = (a: LedgerPurchase, b: LedgerPurchase) => cmp(b.date, a.date) || cmp(b.createdAt, a.createdAt);

export function sortLedger(purchases: LedgerPurchase[], sort: LedgerSort): LedgerPurchase[] {
  if (sort === "date") return purchases; // as loaded
  const sorted = [...purchases];
  switch (sort) {
    case "date-asc":
      return sorted.sort((a, b) => -newest(a, b));
    case "cost-desc":
      return sorted.sort((a, b) => b.totalCents - a.totalCents || newest(a, b)); // integer cents: exact
    case "cost-asc":
      return sorted.sort((a, b) => a.totalCents - b.totalCents || newest(a, b));
    case "store":
      // A to Z ignoring case; purchases without a store last.
      return sorted.sort((a, b) => {
        if (a.store === null || b.store === null) return a.store === b.store ? newest(a, b) : a.store === null ? 1 : -1;
        return a.store.localeCompare(b.store, undefined, { sensitivity: "base" }) || newest(a, b);
      });
    case "added":
      return sorted.sort((a, b) => cmp(b.createdAt, a.createdAt));
  }
}
