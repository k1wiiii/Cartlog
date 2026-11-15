"use client";

import Link from "next/link";
import { useCallback, useOptimistic, useState, useTransition } from "react";
import { Toast } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { updateItemCategory, updateItemStatus } from "./actions";
import { addInventoryItemToList } from "@/features/shopping-list/actions";
import type { InventoryItem } from "./queries";
import type { InventoryCategory, InventoryStatus } from "./schema";

// Groups in the order they're shown. "unassigned" collects what hasn't been
// put in a place yet (everything added from a receipt starts there).
const GROUPS: Array<{ category: InventoryCategory; title: string; icon: string }> = [
  { category: "pantry", title: "Pantry", icon: "🥫" },
  { category: "fridge", title: "Fridge", icon: "🧊" },
  { category: "freezer", title: "Freezer", icon: "❄️" },
  { category: "unassigned", title: "Not sorted yet", icon: "📦" },
];

// Colour-coded so the list can be scanned at a glance.
const STATUSES: Array<{ status: InventoryStatus; label: string; on: string; edge: string }> = [
  { status: "available", label: "Available", on: "bg-emerald-600 text-white ring-emerald-600", edge: "border-l-emerald-500" },
  { status: "running_low", label: "Running low", on: "bg-amber-400 text-amber-950 ring-amber-400", edge: "border-l-amber-400" },
  { status: "finished", label: "Finished", on: "bg-stone-500 text-white ring-stone-500", edge: "border-l-stone-300" },
];

type Change = { id: string; status: InventoryStatus } | { id: string; category: InventoryCategory };

export function InventoryList({ items }: { items: InventoryItem[] }) {
  // `items` comes from the server. While a status change is in flight, the
  // optimistic list shows it straight away; when the server answers, the
  // page refreshes with the saved state. If the save fails, React drops the
  // optimistic change, so the item goes back to what it was.
  const [shown, showChange] = useOptimistic(items, (state, change: Change) =>
    state.map((item) => (item.id === change.id ? { ...item, ...change } : item)),
  );
  const [, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<{ message: string; tone: "error" | "info" } | null>(null);
  // Items added to the shopping list from here (shown as "On the list").
  const [addedToList, setAddedToList] = useState<ReadonlySet<string>>(new Set());
  const closeToast = useCallback(() => setToast(null), []);

  function changeStatus(item: InventoryItem, status: InventoryStatus) {
    if (item.status === status) return;
    startTransition(async () => {
      showChange({ id: item.id, status });
      let error: string | null = null;
      try {
        const result = await updateItemStatus(item.id, status);
        if (!result.ok) error = result.error;
      } catch {
        error = "We couldn't reach the server.";
      }
      // The list now shows the status the server has, which may not be the
      // one it had when tapped (someone else may have changed it), so the
      // message doesn't claim either.
      if (error) setToast({ message: `Couldn't change “${item.name}”. ${error}`, tone: "error" });
    });
  }

  function changeCategory(item: InventoryItem, category: InventoryCategory) {
    if (item.category === category) return;
    startTransition(async () => {
      showChange({ id: item.id, category });
      let error: string | null = null;
      try {
        const result = await updateItemCategory(item.id, category);
        if (!result.ok) error = result.error;
      } catch {
        error = "We couldn't reach the server.";
      }
      if (error) setToast({ message: `Couldn't move “${item.name}”. ${error}`, tone: "error" });
    });
  }

  // One tap: put this item on the shared shopping list. Only its id is sent;
  // the server checks it belongs to this household and copies the name.
  function addToList(item: InventoryItem) {
    setAddedToList((s) => new Set(s).add(item.id)); // shows "On the list" at once
    startTransition(async () => {
      let error: string | null = null;
      try {
        const result = await addInventoryItemToList({ inventoryItemId: item.id });
        if (!result.ok) error = result.error;
      } catch {
        error = "We couldn't reach the server.";
      }
      if (error) {
        setAddedToList((s) => {
          const next = new Set(s);
          next.delete(item.id);
          return next;
        });
        setToast({ message: `Couldn't add “${item.name}” to the list. ${error}`, tone: "error" });
      }
    });
  }

  const search = query.trim().toLowerCase();
  const matches = search ? shown.filter((item) => item.name.toLowerCase().includes(search)) : shown;

  if (items.length === 0) {
    return (
      <div className="space-y-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-black/5">
        <div aria-hidden className="text-5xl">🧺</div>
        <p className="text-lg text-stone-700">Nothing here yet. Items from the receipts you scan appear here.</p>
        <Link
          href="/purchases/scan"
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-emerald-700 px-5 text-base font-semibold text-white hover:bg-emerald-800"
        >
          📷 Scan a receipt
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <label htmlFor="inventory-search" className="sr-only">
          Search the inventory
        </label>
        <div className="relative">
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-stone-400">
            🔍
          </span>
          <input
            id="inventory-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search, e.g. milk"
            autoComplete="off"
            className="min-h-12 w-full rounded-xl bg-white py-3 pl-12 pr-4 text-base text-stone-900 ring-1 ring-stone-300 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </div>
        <p className="px-1 text-sm text-stone-500" aria-live="polite">
          {search ? `${matches.length} of ${shown.length} items` : `${shown.length} items`}
        </p>
      </div>

      {matches.length === 0 ? (
        <p className="rounded-2xl bg-white p-6 text-center text-base text-stone-600 ring-1 ring-black/5">
          No items match “{query.trim()}”.
        </p>
      ) : (
        GROUPS.map(({ category, title, icon }) => {
          const group = matches.filter((item) => item.category === category);
          if (group.length === 0) return null;
          return (
            <section key={category} aria-labelledby={`group-${category}`} className="space-y-3">
              <h2 id={`group-${category}`} className="flex items-baseline gap-2 px-1 text-lg font-semibold text-stone-900">
                <span aria-hidden>{icon}</span> {title}
                <span className="text-sm font-normal text-stone-500">{group.length}</span>
              </h2>
              <ul className="space-y-3">
                {group.map((item) => (
                  <InventoryRow
                    key={item.id}
                    item={item}
                    onList={addedToList.has(item.id)}
                    onChange={(status) => changeStatus(item, status)}
                    onCategory={(next) => changeCategory(item, next)}
                    onAddToList={() => addToList(item)}
                  />
                ))}
              </ul>
            </section>
          );
        })
      )}

      {toast && <Toast message={toast.message} tone={toast.tone} onClose={closeToast} />}
    </div>
  );
}

function InventoryRow({
  item,
  onList,
  onChange,
  onCategory,
  onAddToList,
}: {
  item: InventoryItem;
  onList: boolean;
  onChange: (status: InventoryStatus) => void;
  onCategory: (category: InventoryCategory) => void;
  onAddToList: () => void;
}) {
  const current = STATUSES.find((s) => s.status === item.status) ?? STATUSES[0];
  const finished = item.status === "finished";
  return (
    <li className={`rounded-2xl border-l-8 bg-white p-4 shadow-sm ring-1 ring-black/5 ${current.edge}`}>
      <div className="mb-3">
        <p className={`text-lg font-semibold ${finished ? "text-stone-400 line-through" : "text-stone-900"}`}>{item.name}</p>
        <p className="text-sm text-stone-500">
          {item.lastPurchasedDate ? `Last bought ${formatDate(item.lastPurchasedDate)}` : "Not bought yet"}
        </p>
      </div>
      <div role="group" aria-label={`Status of ${item.name}`} className="grid grid-cols-3 gap-2">
        {STATUSES.map(({ status, label, on }) => {
          const selected = item.status === status;
          return (
            <button
              key={status}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(status)}
              className={`min-h-12 rounded-xl px-2 text-sm font-semibold ring-1 transition-colors sm:text-base ${
                selected ? on : "bg-white text-stone-700 ring-stone-300 hover:bg-stone-50"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex min-h-11 items-center gap-2 text-sm text-stone-600">
          <span>Kept in</span>
          <select
            value={item.category}
            onChange={(e) => onCategory(e.target.value as InventoryCategory)}
            aria-label={`Where ${item.name} is kept`}
            className="min-h-11 rounded-xl bg-white px-3 text-base text-stone-900 ring-1 ring-stone-300 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            {GROUPS.map((g) => (
              <option key={g.category} value={g.category}>
                {g.title}
              </option>
            ))}
          </select>
        </label>
        {item.status !== "available" &&
          (onList ? (
            <span className="ml-auto inline-flex min-h-11 items-center px-2 text-base font-medium text-emerald-800">
              ✓ On the list
            </span>
          ) : (
            <button
              type="button"
              onClick={onAddToList}
              className="ml-auto inline-flex min-h-11 items-center gap-1 rounded-xl bg-emerald-50 px-4 text-base font-semibold text-emerald-900 ring-1 ring-emerald-200 hover:bg-emerald-100"
            >
              <span aria-hidden>+</span> Shopping list
            </button>
          ))}
      </div>
    </li>
  );
}
