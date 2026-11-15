"use client";

import Link from "next/link";
import { createElement, useCallback, useOptimistic, useState, useTransition } from "react";
import { Ban, BatteryLow, Check, ListPlus, Search, type LucideIcon } from "lucide-react";
import { Toast } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { updateItemStatus } from "./actions";
import { addInventoryItemToList } from "@/features/shopping-list/actions";
import type { InventoryItem } from "./queries";
import type { InventoryStatus } from "./schema";

// Colour-coded so the list can be scanned at a glance: green = available,
// yellow = running low, grey = finished. `thumb` is the slider's coloured
// knob, `slot` moves it to that status's third of the track.
const STATUSES: Array<{ status: InventoryStatus; label: string; thumb: string; slot: string; text: string; Icon: LucideIcon }> = [
  { status: "available", label: "Available", thumb: "bg-emerald-500", slot: "translate-x-0", text: "text-emerald-700", Icon: Check },
  { status: "running_low", label: "Running low", thumb: "bg-amber-400", slot: "translate-x-full", text: "text-amber-700", Icon: BatteryLow },
  { status: "finished", label: "Finished", thumb: "bg-stone-400", slot: "translate-x-[200%]", text: "text-stone-500", Icon: Ban },
];

type Change = { id: string; status: InventoryStatus };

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
          href="/purchases/new?mode=scan"
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-emerald-700 px-5 text-base font-semibold text-white hover:bg-emerald-800"
        >
          📷 Scan a receipt
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <label htmlFor="inventory-search" className="sr-only">
          Search the inventory
        </label>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400" />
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
        // One list, A to Z. If a very narrow phone can't fit the columns, the
        // table scrolls sideways inside this box (never the whole page), with
        // the item name pinned on the left.
        <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-2xl sm:shadow-sm sm:ring-1 sm:ring-black/5">
          <table className="w-full min-w-[320px] border-collapse bg-white text-left">
            <caption className="sr-only">Everything at home, A to Z</caption>
            <thead>
              <tr className="border-b border-stone-200 text-xs font-semibold uppercase tracking-wide text-stone-500">
                <th scope="col" className="sticky left-0 z-10 bg-white py-2 pl-4 pr-2 font-semibold">
                  Item
                </th>
                <th scope="col" className="px-2 py-2 font-semibold">
                  Status
                </th>
                <th scope="col" className="py-2 pl-2 pr-4 text-right font-semibold">
                  <span className="sr-only">Shopping list</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {matches.map((item) => (
                <InventoryRow
                  key={item.id}
                  item={item}
                  onList={addedToList.has(item.id)}
                  onChange={(status) => changeStatus(item, status)}
                  onAddToList={() => addToList(item)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {toast && <Toast message={toast.message} tone={toast.tone} onClose={closeToast} />}
    </div>
  );
}

function InventoryRow({
  item,
  onList,
  onChange,
  onAddToList,
}: {
  item: InventoryItem;
  onList: boolean;
  onChange: (status: InventoryStatus) => void;
  onAddToList: () => void;
}) {
  const current = STATUSES.find((s) => s.status === item.status) ?? STATUSES[0];
  const finished = item.status === "finished";
  return (
    <tr className="border-b border-stone-100 last:border-b-0">
      {/* Item: pinned on the left when the table scrolls sideways. */}
      <th scope="row" className="sticky left-0 z-10 bg-white py-2 pl-4 pr-2 align-middle font-normal">
        <span
          className={`block break-words text-base font-semibold leading-tight transition-colors duration-300 ease-in-out ${
            finished ? "text-stone-400 line-through" : "text-stone-900"
          }`}
        >
          {item.name}
        </span>
        <span className="mt-0.5 block text-xs leading-tight text-stone-500">
          <span className={`font-semibold transition-colors duration-300 ease-in-out ${current.text}`}>{current.label}</span>
          {" · "}
          {item.lastPurchasedDate ? formatDate(item.lastPurchasedDate) : "Not bought yet"}
        </span>
      </th>

      {/* Status: a 3-position slider. Each third is a button; the coloured
          knob glides (position and colour together) to the chosen one. */}
      <td className="w-[136px] px-2 py-2 align-middle">
        <div
          role="group"
          aria-label={`Status of ${item.name}`}
          className="relative grid h-10 w-[120px] grid-cols-3 rounded-full bg-stone-100 p-1 ring-1 ring-inset ring-stone-200"
        >
          <span
            aria-hidden
            className={`absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full shadow-sm transition-all duration-300 ease-in-out motion-reduce:transition-none ${current.thumb} ${current.slot}`}
          />
          {STATUSES.map(({ status, label, Icon }) => {
            const selected = item.status === status;
            return (
              <button
                key={status}
                type="button"
                aria-pressed={selected}
                aria-label={label}
                title={label}
                onClick={() => onChange(status)}
                className={`relative z-10 flex items-center justify-center rounded-full transition-all duration-300 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 active:scale-90 ${
                  selected ? (status === "running_low" ? "text-amber-950" : "text-white") : "text-stone-400 hover:text-stone-600"
                }`}
              >
                {createElement(Icon, { "aria-hidden": true, className: "h-4 w-4", strokeWidth: 2.5 })}
              </button>
            );
          })}
        </div>
      </td>

      {/* Shopping list */}
      <td className="w-14 py-2 pl-2 pr-4 text-right align-middle">
        {item.status !== "available" &&
          (onList ? (
            <span className="inline-flex h-10 items-center gap-1 text-sm font-semibold text-emerald-700" title="On the shopping list">
              <Check aria-hidden className="h-4 w-4" strokeWidth={2.5} />
              <span className="sr-only">{item.name} is on the shopping list</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={onAddToList}
              aria-label={`Add ${item.name} to the shopping list`}
              title="Add to the shopping list"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 transition-colors duration-300 ease-in-out hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
            >
              <ListPlus aria-hidden className="h-5 w-5" />
            </button>
          ))}
      </td>
    </tr>
  );
}
