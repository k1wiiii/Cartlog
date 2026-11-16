import type { InventoryItem } from "./queries";

// Ways to sort the inventory on screen (in the browser only; nothing is
// saved). "custom" is the household's own drag-and-drop order, as loaded.
export const INVENTORY_SORTS = [
  { value: "custom", label: "Your order" },
  { value: "name", label: "A to Z" },
  { value: "bought", label: "Last bought" },
  { value: "added", label: "Date added" },
] as const;
export type InventorySort = (typeof INVENTORY_SORTS)[number]["value"];

const byName = (a: InventoryItem, b: InventoryItem) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
// Newest first; "never" last. ISO dates/timestamps compare correctly as text.
const newestFirst = (a: string | null, b: string | null) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? 1 : -1);

export function sortInventory(items: InventoryItem[], sort: InventorySort): InventoryItem[] {
  if (sort === "custom") return items; // already in the household's order
  const sorted = [...items];
  if (sort === "name") sorted.sort(byName);
  else if (sort === "bought") sorted.sort((a, b) => newestFirst(a.lastPurchasedDate, b.lastPurchasedDate) || byName(a, b));
  else sorted.sort((a, b) => newestFirst(a.createdAt, b.createdAt) || byName(a, b));
  return sorted;
}
