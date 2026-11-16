"use client";

import Link from "next/link";
import { createElement, useCallback, useId, useMemo, useOptimistic, useState, useTransition } from "react";
import { Ban, BatteryLow, Check, GripVertical, ListPlus, Search, Trash2, type LucideIcon } from "lucide-react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import { Dialog, Toast } from "@/components/ui";
import { SortSelect } from "@/components/ui/sort-select";
import { formatDate } from "@/lib/format";
import { deleteInventoryItem, reorderInventoryItems, updateItemStatus } from "./actions";
import { addInventoryItemToList } from "@/features/shopping-list/actions";
import type { InventoryItem } from "./queries";
import type { InventoryStatus } from "./schema";
import { INVENTORY_SORTS, sortInventory, type InventorySort } from "./sort";
import { SLIDE_MS, useSwipeLeft } from "./swipe";

// Colour-coded so the list can be scanned at a glance: green = available,
// yellow = running low, grey = finished. `thumb` is the slider's coloured
// knob, `slot` moves it to that status's third of the track.
const STATUSES: Array<{ status: InventoryStatus; label: string; thumb: string; slot: string; text: string; Icon: LucideIcon }> = [
  { status: "available", label: "Available", thumb: "bg-emerald-500", slot: "translate-x-0", text: "text-emerald-700", Icon: Check },
  { status: "running_low", label: "Running low", thumb: "bg-amber-400", slot: "translate-x-full", text: "text-amber-700", Icon: BatteryLow },
  { status: "finished", label: "Finished", thumb: "bg-stone-400", slot: "translate-x-[200%]", text: "text-stone-500", Icon: Ban },
];

// Changes shown straight away (useOptimistic), before the server confirms.
type Change =
  | { kind: "status"; id: string; status: InventoryStatus }
  | { kind: "order"; ids: string[] } // every item, top to bottom
  | { kind: "delete"; id: string };

function applyChange(state: InventoryItem[], change: Change): InventoryItem[] {
  switch (change.kind) {
    case "status":
      return state.map((item) => (item.id === change.id ? { ...item, status: change.status } : item));
    case "delete":
      return state.filter((item) => item.id !== change.id);
    case "order": {
      const position = new Map(change.ids.map((id, i) => [id, i]));
      // Items the order doesn't mention (added meanwhile) stay at the end.
      return [...state].sort((a, b) => (position.get(a.id) ?? Infinity) - (position.get(b.id) ?? Infinity));
    }
  }
}

export function InventoryList({ items }: { items: InventoryItem[] }) {
  // `items` comes from the server. While a change is in flight, the
  // optimistic list shows it straight away; when the server answers, the
  // page refreshes with the saved state. If the save fails, React drops the
  // optimistic change, so the list goes back to what it was.
  const [shown, showChange] = useOptimistic(items, applyChange);
  const [, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<InventorySort>("custom"); // on screen only
  const [toast, setToast] = useState<{ message: string; tone: "error" | "info" } | null>(null);
  // Items added to the shopping list from here (shown as "On the list").
  const [addedToList, setAddedToList] = useState<ReadonlySet<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<InventoryItem | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const dndId = useId(); // stable ids for dnd-kit's screen-reader text (no hydration mismatch)

  // Dragging starts only from the grip handle. The handle has
  // `touch-action: none`, so on a phone a drag that starts there never
  // scrolls the page; anywhere else on the row the page scrolls as usual.
  // A few pixels of movement are needed first, so a plain tap does nothing.
  // Keyboard: focus the handle, Space to pick up, arrows to move, Space to drop.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Runs `save` in a transition with an optimistic change; shows `failed` and
  // drops the change if the server says no.
  function run(change: Change, save: () => Promise<{ ok: boolean; error?: string }>, failed: string) {
    startTransition(async () => {
      showChange(change);
      let error: string | null = null;
      try {
        const result = await save();
        if (!result.ok) error = result.error ?? null;
      } catch {
        error = "We couldn't reach the server.";
      }
      if (error) setToast({ message: `${failed} ${error}`, tone: "error" });
    });
  }

  // From the status slider or a swipe. "Finished" also puts the item on the
  // shopping list (the server does both); the tick shows at once.
  function changeStatus(item: InventoryItem, status: InventoryStatus) {
    if (item.status === status) return;
    const wasOnList = addedToList.has(item.id);
    const setOnList = (on: boolean) =>
      setAddedToList((prev) => {
        const next = new Set(prev);
        if (on) next.add(item.id);
        else next.delete(item.id);
        return next;
      });
    if (status === "finished") setOnList(true);
    startTransition(async () => {
      showChange({ kind: "status", id: item.id, status });
      try {
        const result = await updateItemStatus(item.id, status);
        // On failure the list shows the status the server has, which may not
        // be the one it had when tapped, so the message doesn't claim either.
        if (!result.ok) {
          setOnList(wasOnList);
          setToast({ message: `Couldn't change “${item.name}”. ${result.error}`, tone: "error" });
        } else if (result.addedToList === false) {
          setOnList(wasOnList);
          setToast({ message: `“${item.name}” is finished, but couldn't go on the shopping list. Tap + to add it.`, tone: "error" });
        } else if (result.addedToList) {
          setToast({ message: `“${item.name}” is finished and on the shopping list.`, tone: "info" });
        }
      } catch {
        setOnList(wasOnList);
        setToast({ message: `Couldn't change “${item.name}”. We couldn't reach the server.`, tone: "error" });
      }
    });
  }

  function deleteItem(item: InventoryItem) {
    setConfirmDelete(null);
    run({ kind: "delete", id: item.id }, () => deleteInventoryItem({ itemId: item.id }), `Couldn't delete “${item.name}”.`);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const ids = shown.map((item) => item.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const next = arrayMove(ids, from, to);
    run({ kind: "order", ids: next }, () => reorderInventoryItems({ itemIds: next }), "Couldn't save the new order.");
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
  // Sorted in the browser: no extra request. Recomputed only when the list,
  // the search or the sort changes.
  const matches = useMemo(() => {
    const found = search ? shown.filter((item) => item.name.toLowerCase().includes(search)) : shown;
    return sortInventory(found, sort);
  }, [shown, search, sort]);
  // Moving items only makes sense on the whole list in the household's own
  // order, not a search result or another sort.
  const canReorder = !search && sort === "custom" && shown.length > 1;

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
        <div className="flex items-center justify-between gap-3 px-1">
          <p className="min-w-0 text-sm text-stone-500" aria-live="polite">
            {search
              ? `${matches.length} of ${shown.length} items`
              : sort !== "custom" && shown.length > 1
                ? `${shown.length} items · pick “Your order” to move items`
                : `${shown.length} items`}
          </p>
          {shown.length > 1 && <SortSelect value={sort} options={INVENTORY_SORTS} onChange={setSort} />}
        </div>
      </div>

      {matches.length === 0 ? (
        <p className="rounded-2xl bg-white p-6 text-center text-base text-stone-600 ring-1 ring-black/5">
          No items match “{query.trim()}”.
        </p>
      ) : (
        // One list, in the household's own order. If a very narrow phone
        // can't fit the columns, the table scrolls sideways inside this box
        // (never the whole page), with the item name pinned on the left.
        <div className="-mx-4 overflow-x-auto sm:mx-0 sm:rounded-2xl sm:shadow-sm sm:ring-1 sm:ring-black/5">
          <DndContext
            id={dndId}
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={onDragEnd}
          >
            <table className="w-full min-w-[340px] border-collapse bg-white text-left">
              <caption className="sr-only">Everything at home. Drag the grip handle to move an item. On a phone, swipe an item left to mark it finished.</caption>
              <thead>
                <tr className="border-b border-stone-200 text-xs font-semibold uppercase tracking-wide text-stone-500">
                  <th scope="col" className="sticky left-0 z-10 bg-white py-2 pl-12 pr-2 font-semibold">
                    Item
                  </th>
                  <th scope="col" className="px-2 py-2 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="py-2 pl-1 pr-2 text-right font-semibold">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <SortableContext items={matches.map((item) => item.id)} strategy={verticalListSortingStrategy}>
                <tbody>
                  {matches.map((item) => (
                    <InventoryRow
                      key={item.id}
                      item={item}
                      canReorder={canReorder}
                      onList={addedToList.has(item.id)}
                      onChange={(status) => changeStatus(item, status)}
                      onAddToList={() => addToList(item)}
                      onDelete={() => setConfirmDelete(item)}
                    />
                  ))}
                </tbody>
              </SortableContext>
            </table>
          </DndContext>
        </div>
      )}

      <Dialog
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title={`Delete “${confirmDelete?.name ?? ""}”?`}
        description="It's removed from the list for everyone in your household. Past purchases and the shopping list aren't changed."
      >
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setConfirmDelete(null)}
            className="min-h-12 rounded-xl text-base font-semibold text-stone-700 ring-1 ring-stone-300 hover:bg-stone-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => confirmDelete && deleteItem(confirmDelete)}
            className="min-h-12 rounded-xl bg-red-700 text-base font-semibold text-white hover:bg-red-800"
          >
            Delete
          </button>
        </div>
      </Dialog>

      {toast && <Toast message={toast.message} tone={toast.tone} onClose={closeToast} />}
    </div>
  );
}

function InventoryRow({
  item,
  canReorder,
  onList,
  onChange,
  onAddToList,
  onDelete,
}: {
  item: InventoryItem;
  canReorder: boolean;
  onList: boolean;
  onChange: (status: InventoryStatus) => void;
  onAddToList: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !canReorder,
  });
  const current = STATUSES.find((s) => s.status === item.status) ?? STATUSES[0];
  const finished = item.status === "finished";
  // While dragged, the row floats above the others (with a shadow).
  const cell = isDragging ? "bg-emerald-50" : "bg-white";
  // Swipe left to finish (not while it's being moved, or already finished).
  const swipe = useSwipeLeft({ enabled: !finished && !isDragging, onCommit: () => onChange("finished") });

  return (
    <tr
      ref={setNodeRef}
      {...swipe.rowProps}
      style={swipe.style ?? { transform: CSS.Translate.toString(transform), transition }}
      className={`touch-pan-y border-b border-stone-100 last:border-b-0 motion-reduce:transition-none ${isDragging ? "relative z-20 shadow-lg" : ""}`}
    >
      {/* Item: pinned on the left when the table scrolls sideways, with the
          drag handle in front of the name. */}
      <th scope="row" className={`sticky left-0 z-10 py-2 pr-2 pl-1 align-middle font-normal ${cell}`}>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-no-swipe
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            disabled={!canReorder}
            aria-label={`Move ${item.name}`}
            title={canReorder ? "Drag to move" : "Clear the search and pick “Your order” to move items"}
            className={`flex h-11 w-10 shrink-0 touch-none items-center justify-center rounded-lg text-stone-400 select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-30 ${
              isDragging ? "cursor-grabbing text-emerald-700" : "cursor-grab hover:bg-stone-100 hover:text-stone-600"
            }`}
          >
            <GripVertical aria-hidden className="size-5" />
          </button>
          <div className="min-w-0">
            <span
              className={`block break-words text-base font-semibold leading-tight transition-colors duration-300 ease-in-out ${
                finished ? "text-stone-400 line-through" : "text-stone-900"
              }`}
            >
              {item.name}
              {/* How many are at home, when more than one was bought (or a weight). */}
              {!finished && item.quantity !== 1 && (
                <span className="font-medium text-stone-500 no-underline"> × {item.quantity}</span>
              )}
            </span>
            <span className="mt-0.5 block text-xs leading-tight text-stone-500">
              <span className={`font-semibold transition-colors duration-300 ease-in-out ${current.text}`}>{current.label}</span>
              {" · "}
              {item.lastPurchasedDate ? formatDate(item.lastPurchasedDate) : "Not bought yet"}
            </span>
          </div>
        </div>
      </th>

      {/* Status: a 3-position slider. Each third is a button; the coloured
          knob glides (position and colour together) to the chosen one. */}
      <td className={`w-[136px] px-2 py-2 align-middle ${cell}`}>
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

      {/* Shopping list, then delete. */}
      <td className={`relative py-2 pl-1 pr-2 align-middle ${cell}`}>
        {/* Behind the row as it slides left: just right of it, as wide as
            the pull (so it never makes the table wider). Darker once letting
            go will finish the item. */}
        {swipe.offset < 0 && (
          <span
            aria-hidden
            style={{
              width: -swipe.offset,
              transition: swipe.phase === "dragging" ? "background-color 150ms" : `width ${SLIDE_MS}ms ease-out, background-color 150ms`,
            }}
            className={`pointer-events-none absolute inset-y-0 left-full flex items-center gap-2 overflow-hidden whitespace-nowrap pl-5 text-base font-semibold text-white ${
              swipe.armed || swipe.phase === "leaving" ? "bg-orange-600" : "bg-orange-400"
            }`}
          >
            <Ban aria-hidden className={`size-5 shrink-0 transition-transform duration-150 ${swipe.armed ? "scale-125" : ""}`} strokeWidth={2.5} />
            Finished
          </span>
        )}
        <div className="flex items-center justify-end gap-1">
          {item.status !== "available" &&
            (onList ? (
              <span className="inline-flex size-10 items-center justify-center text-emerald-700" title="On the shopping list">
                <Check aria-hidden className="h-4 w-4" strokeWidth={2.5} />
                <span className="sr-only">{item.name} is on the shopping list</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={onAddToList}
                aria-label={`Add ${item.name} to the shopping list`}
                title="Add to the shopping list"
                className="inline-flex size-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200 transition-colors duration-300 ease-in-out hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                <ListPlus aria-hidden className="h-5 w-5" />
              </button>
            ))}
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Delete ${item.name}`}
            title="Delete"
            className="inline-flex size-10 items-center justify-center rounded-lg text-stone-400 transition-colors hover:bg-red-50 hover:text-red-700 focus:outline-none focus-visible:bg-red-50 focus-visible:text-red-700 focus-visible:ring-2 focus-visible:ring-red-600"
          >
            <Trash2 aria-hidden className="h-5 w-5" />
          </button>
        </div>
      </td>
    </tr>
  );
}
