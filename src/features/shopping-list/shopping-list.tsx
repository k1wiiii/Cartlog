"use client";

import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Toast } from "@/components/ui";
import {
  addInventoryItemToList,
  addShoppingListItem,
  clearCheckedItems,
  removeShoppingListItem,
  setShoppingListItemChecked,
} from "./actions";
import { addItemSchema, nameKey, type ListSuggestion, type ShoppingListItem } from "./schema";

// Optimistic changes, shown at once while the server saves them. When an
// action finishes, the server's refresh() sends the saved list as new
// props. If it fails, React drops the optimistic change (the item goes back)
// and a toast says why.
type Change =
  | { type: "add"; item: ShoppingListItem }
  | { type: "check"; id: string; checked: boolean }
  | { type: "remove"; id: string }
  | { type: "clearChecked" };

function applyChange(items: ShoppingListItem[], change: Change): ShoppingListItem[] {
  switch (change.type) {
    case "add": {
      const key = nameKey(change.item.name);
      if (items.some((i) => !i.checked && nameKey(i.name) === key)) return items; // already there
      const ticked = items.find((i) => i.checked && nameKey(i.name) === key);
      if (ticked) return items.map((i) => (i === ticked ? { ...i, checked: false, checkedAt: null } : i));
      return [...items, change.item];
    }
    case "check":
      return items.map((i) =>
        i.id === change.id ? { ...i, checked: change.checked, checkedAt: change.checked ? new Date().toISOString() : null } : i,
      );
    case "remove":
      return items.filter((i) => i.id !== change.id);
    case "clearChecked":
      return items.filter((i) => !i.checked);
  }
}

const isTemp = (id: string) => id.startsWith("temp:");
const REFRESH_EVERY_MS = 30_000;

export function ShoppingList({ items, suggestions }: { items: ShoppingListItem[]; suggestions: ListSuggestion[] }) {
  const router = useRouter();
  const [shown, show] = useOptimistic(items, applyChange);
  const [, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "error" | "info" } | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const nameInput = useRef<HTMLInputElement>(null);
  const tempCounter = useRef(0);

  // Shared list: pick up changes made on other phones when this one comes
  // back to the app, and every 30 seconds while it's on screen.
  useEffect(() => {
    let last = Date.now();
    const refreshIfStale = (force = false) => {
      if (document.visibilityState !== "visible") return;
      if (!force && Date.now() - last < 5_000) return;
      last = Date.now();
      router.refresh();
    };
    const onVisible = () => refreshIfStale();
    const timer = setInterval(() => refreshIfStale(true), REFRESH_EVERY_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [router]);

  function fail(message: string) {
    setToast({ message, tone: "error" });
  }

  function addTyped(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = addItemSchema.safeParse({ name, note });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Check the item name");
      nameInput.current?.focus();
      return;
    }
    setFieldError(null);
    const typed = { name, note };
    setName("");
    setNote("");
    nameInput.current?.focus(); // ready for the next item
    const alreadyThere = shown.some((i) => !i.checked && nameKey(i.name) === nameKey(parsed.data.name));

    startTransition(async () => {
      show({ type: "add", item: tempItem(parsed.data.name, parsed.data.note) });
      try {
        const result = await addShoppingListItem(parsed.data);
        if (!result.ok) {
          // Give the text back so nothing typed is lost.
          setName((current) => current || typed.name);
          setNote((current) => current || typed.note);
          fail(result.error);
        } else if (result.alreadyOnList || alreadyThere) {
          setToast({ message: `“${result.name}” is already on the list.`, tone: "info" });
        }
      } catch {
        setName((current) => current || typed.name);
        setNote((current) => current || typed.note);
        fail("We couldn't reach the server. Check your connection and try again.");
      }
    });
  }

  function addSuggestion(suggestion: ListSuggestion) {
    startTransition(async () => {
      show({ type: "add", item: tempItem(suggestion.name, null) });
      try {
        const result = await addInventoryItemToList({ inventoryItemId: suggestion.inventoryItemId });
        if (!result.ok) fail(result.error);
      } catch {
        fail("We couldn't reach the server. Check your connection and try again.");
      }
    });
  }

  function setChecked(item: ShoppingListItem, checked: boolean) {
    if (isTemp(item.id) || item.checked === checked) return;
    startTransition(async () => {
      show({ type: "check", id: item.id, checked });
      try {
        const result = await setShoppingListItemChecked({ itemId: item.id, checked });
        if (!result.ok) fail(`Couldn't update “${item.name}”. ${result.error}`);
      } catch {
        fail(`Couldn't update “${item.name}”. Check your connection and try again.`);
      }
    });
  }

  function remove(item: ShoppingListItem) {
    if (isTemp(item.id)) return;
    startTransition(async () => {
      show({ type: "remove", id: item.id });
      try {
        const result = await removeShoppingListItem({ itemId: item.id });
        if (!result.ok) fail(`Couldn't remove “${item.name}”. ${result.error}`);
      } catch {
        fail(`Couldn't remove “${item.name}”. Check your connection and try again.`);
      }
    });
  }

  function clearTicked() {
    startTransition(async () => {
      show({ type: "clearChecked" });
      try {
        const result = await clearCheckedItems();
        if (!result.ok) fail(result.error);
      } catch {
        fail("We couldn't clear the ticked items. Check your connection and try again.");
      }
    });
  }

  function tempItem(itemName: string, itemNote: string | null): ShoppingListItem {
    return {
      id: `temp:${++tempCounter.current}`,
      name: itemName,
      note: itemNote,
      checked: false,
      checkedAt: null,
      createdAt: new Date().toISOString(),
    };
  }

  const toBuy = shown.filter((i) => !i.checked);
  const inTrolley = shown
    .filter((i) => i.checked)
    .sort((a, b) => (b.checkedAt ?? "").localeCompare(a.checkedAt ?? ""));
  const openNames = new Set(toBuy.map((i) => nameKey(i.name)));
  const shownSuggestions = suggestions.filter((s) => !openNames.has(nameKey(s.name)));

  return (
    <div className="space-y-6">
      {/* Add an item */}
      <form onSubmit={addTyped} noValidate className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
        <div className="space-y-1">
          <label htmlFor="list-name" className="block text-base font-semibold text-stone-900">
            Add an item
          </label>
          <input
            ref={nameInput}
            id="list-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Milk"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={120}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? "list-name-error" : undefined}
            className="min-h-12 w-full rounded-xl bg-white px-4 text-base text-stone-900 ring-1 ring-stone-300 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
          {fieldError && (
            <p id="list-name-error" className="text-sm font-medium text-red-700">
              {fieldError}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="flex-1">
            <label htmlFor="list-note" className="sr-only">
              Note (optional)
            </label>
            <input
              id="list-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional), e.g. 2 packs"
              autoComplete="off"
              maxLength={60}
              className="min-h-12 w-full rounded-xl bg-white px-4 text-base text-stone-900 ring-1 ring-stone-300 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          <button
            type="submit"
            className="min-h-12 rounded-xl bg-emerald-700 px-6 text-base font-semibold text-white hover:bg-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
          >
            + Add
          </button>
        </div>
      </form>

      {/* One tap from the inventory */}
      {shownSuggestions.length > 0 && (
        <section aria-labelledby="suggestions-heading" className="space-y-2">
          <h2 id="suggestions-heading" className="px-1 text-lg font-semibold text-stone-900">
            Running out at home
          </h2>
          <ul className="flex flex-wrap gap-2">
            {shownSuggestions.map((s) => (
              <li key={s.inventoryItemId}>
                <button
                  type="button"
                  onClick={() => addSuggestion(s)}
                  aria-label={`Add ${s.name} to the list (${s.status === "finished" ? "finished" : "running low"})`}
                  className={`flex min-h-11 items-center gap-2 rounded-full px-4 text-base font-medium ring-1 ${
                    s.status === "finished"
                      ? "bg-stone-100 text-stone-800 ring-stone-300 hover:bg-stone-200"
                      : "bg-amber-50 text-amber-950 ring-amber-300 hover:bg-amber-100"
                  }`}
                >
                  <span aria-hidden className="text-lg font-bold">+</span> {s.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* To buy */}
      <section aria-labelledby="to-buy-heading" className="space-y-2">
        <h2 id="to-buy-heading" className="flex items-baseline gap-2 px-1 text-lg font-semibold text-stone-900">
          To buy <span className="text-sm font-normal text-stone-500">{toBuy.length}</span>
        </h2>
        {toBuy.length === 0 ? (
          <p className="rounded-2xl bg-white p-6 text-center text-base text-stone-600 ring-1 ring-black/5">
            {inTrolley.length > 0 ? "All done! 🎉" : "The list is empty. Add what you need above."}
          </p>
        ) : (
          <ul className="space-y-2">
            {toBuy.map((item) => (
              <ListRow key={item.id} item={item} onCheck={setChecked} onRemove={remove} />
            ))}
          </ul>
        )}
      </section>

      {/* Ticked off */}
      {inTrolley.length > 0 && (
        <section aria-labelledby="trolley-heading" className="space-y-2">
          <div className="flex items-center justify-between gap-2 px-1">
            <h2 id="trolley-heading" className="flex items-baseline gap-2 text-lg font-semibold text-stone-900">
              In the trolley <span className="text-sm font-normal text-stone-500">{inTrolley.length}</span>
            </h2>
            <button
              type="button"
              onClick={clearTicked}
              className="min-h-11 rounded-xl px-3 text-base font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-stone-50"
            >
              Clear ticked
            </button>
          </div>
          <ul className="space-y-2">
            {inTrolley.map((item) => (
              <ListRow key={item.id} item={item} onCheck={setChecked} onRemove={remove} />
            ))}
          </ul>
        </section>
      )}

      {toast && <Toast message={toast.message} tone={toast.tone} onClose={closeToast} />}
    </div>
  );
}

function ListRow({
  item,
  onCheck,
  onRemove,
}: {
  item: ShoppingListItem;
  onCheck: (item: ShoppingListItem, checked: boolean) => void;
  onRemove: (item: ShoppingListItem) => void;
}) {
  const pending = isTemp(item.id);
  return (
    <li className="flex items-stretch gap-2 rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
      <button
        type="button"
        role="checkbox"
        aria-checked={item.checked}
        disabled={pending}
        onClick={() => onCheck(item, !item.checked)}
        className="flex min-h-14 flex-1 items-center gap-3 rounded-2xl px-4 py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:cursor-wait"
      >
        <span
          aria-hidden
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-lg font-bold ring-2 transition-colors ${
            item.checked ? "bg-emerald-600 text-white ring-emerald-600" : "bg-white text-transparent ring-stone-300"
          }`}
        >
          ✓
        </span>
        <span className="min-w-0">
          <span
            className={`block break-words text-lg ${item.checked ? "text-stone-400 line-through" : "font-medium text-stone-900"}`}
          >
            {item.name}
          </span>
          {(item.note || pending) && (
            <span className="block text-sm text-stone-500">{pending ? "Adding…" : item.note}</span>
          )}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onRemove(item)}
        disabled={pending}
        aria-label={`Remove ${item.name}`}
        className="flex w-12 shrink-0 items-center justify-center rounded-2xl text-2xl text-stone-400 hover:bg-stone-50 hover:text-red-700 disabled:opacity-40"
      >
        ×
      </button>
    </li>
  );
}
