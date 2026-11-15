"use client";

import { createElement, useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Apple,
  Banana,
  Beef,
  Carrot,
  Check,
  Cherry,
  Citrus,
  Coffee,
  Cookie,
  Croissant,
  CupSoda,
  Drumstick,
  Egg,
  Fish,
  Grape,
  Milk,
  Plus,
  Salad,
  ShoppingBasket,
  ShoppingCart,
  StickyNote,
  Trash2,
  Wheat,
  X,
  type LucideIcon,
} from "lucide-react";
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

// --- Look and feel ------------------------------------------------------------

// Pastel tiles, like the category grid in the design. Each item always gets
// the same colour (picked from its name).
const TILE_TONES = [
  "bg-[#53B175]/10 border-[#53B175]/40 text-[#3E8E5C]",
  "bg-[#F8A44C]/10 border-[#F8A44C]/50 text-[#C97A26]",
  "bg-[#F7A593]/15 border-[#F7A593]/60 text-[#C6604A]",
  "bg-[#D3B0E0]/20 border-[#D3B0E0]/70 text-[#8E5BA3]",
  "bg-[#FDE598]/25 border-[#FDE598] text-[#A7861C]",
  "bg-[#B7DFF5]/25 border-[#B7DFF5] text-[#3F86AD]",
] as const;

function toneFor(name: string) {
  let sum = 0;
  for (const ch of nameKey(name)) sum = (sum + ch.charCodeAt(0)) % 997;
  return TILE_TONES[sum % TILE_TONES.length];
}

// A friendly icon for common groceries; a basket for everything else.
const ICONS: [RegExp, LucideIcon][] = [
  [/milk|yogh?urt|cheese|butter|cream/, Milk],
  [/egg/, Egg],
  [/bread|bun|croissant|bagel|loaf/, Croissant],
  [/apple/, Apple],
  [/banana/, Banana],
  [/orange|lemon|lime|citrus/, Citrus],
  [/grape/, Grape],
  [/cherr|berr/, Cherry],
  [/carrot/, Carrot],
  [/salad|lettuce|spinach|cabbage|kale|veg|broccoli|cucumber/, Salad],
  [/fish|salmon|tuna|prawn|shrimp/, Fish],
  [/chicken|drumstick|wing/, Drumstick],
  [/beef|pork|mutton|lamb|meat|steak|bacon|ham|sausage/, Beef],
  [/rice|flour|oat|noodle|pasta|cereal|wheat/, Wheat],
  [/coffee|tea\b|milo/, Coffee],
  [/cookie|biscuit|snack|chip|chocolate/, Cookie],
  [/coke|cola|soda|juice|drink|water|sprite|pepsi/, CupSoda],
];

function iconFor(name: string): LucideIcon {
  const key = nameKey(name);
  return ICONS.find(([pattern]) => pattern.test(key))?.[1] ?? ShoppingBasket;
}

function ItemTile({ name, size = "md", dimmed = false }: { name: string; size?: "md" | "lg"; dimmed?: boolean }) {
  const box = size === "lg" ? "h-[88px] w-full rounded-[16px]" : "h-16 w-16 rounded-[14px]";
  const icon = size === "lg" ? "h-10 w-10" : "h-7 w-7";
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center border ${box} ${dimmed ? "border-[#E2E2E2] bg-[#F2F3F2] text-[#B3B3B3]" : toneFor(name)}`}
    >
      {createElement(iconFor(name), { className: icon, strokeWidth: 1.75 })}
    </span>
  );
}

const inputClass =
  "h-[52px] w-full rounded-[15px] bg-[#F2F3F2] pl-12 pr-4 text-base font-medium text-[#181725] placeholder:font-normal placeholder:text-[#7C7C7C] focus:outline-none focus:ring-2 focus:ring-[#53B175]";

// --- The list -------------------------------------------------------------------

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
    <div className="space-y-8 text-[#181725]">
      <AddItemForm
        name={name}
        note={note}
        fieldError={fieldError}
        nameInput={nameInput}
        onNameChange={setName}
        onNoteChange={setNote}
        onSubmit={addTyped}
      />

      {/* One tap from the inventory */}
      {shownSuggestions.length > 0 && (
        <section aria-labelledby="suggestions-heading" className="space-y-4">
          <SectionHeading
            id="suggestions-heading"
            title="Running out at home"
            action={
              <button
                type="button"
                onClick={() => console.log("TODO: wire up")}
                className="min-h-11 px-1 text-base font-semibold text-[#53B175] hover:text-[#3E8E5C] focus:outline-none focus-visible:underline"
              >
                See all
              </button>
            }
          />
          <ul className="-mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
            {shownSuggestions.map((s) => (
              <SuggestionCard key={s.inventoryItemId} suggestion={s} onAdd={addSuggestion} />
            ))}
          </ul>
        </section>
      )}

      {/* To buy */}
      <section aria-labelledby="to-buy-heading" className="space-y-2">
        <SectionHeading id="to-buy-heading" title="To buy" count={toBuy.length} />
        {toBuy.length === 0 ? (
          <EmptyState allDone={inTrolley.length > 0} />
        ) : (
          <ul className="divide-y divide-[#E2E2E2] border-y border-[#E2E2E2]">
            {toBuy.map((item) => (
              <ListRow key={item.id} item={item} onCheck={setChecked} onRemove={remove} />
            ))}
          </ul>
        )}
      </section>

      {/* Ticked off */}
      {inTrolley.length > 0 && (
        <section aria-labelledby="trolley-heading" className="space-y-2">
          <SectionHeading id="trolley-heading" title="In the trolley" count={inTrolley.length} />
          <ul className="divide-y divide-[#E2E2E2] border-y border-[#E2E2E2]">
            {inTrolley.map((item) => (
              <ListRow key={item.id} item={item} onCheck={setChecked} onRemove={remove} />
            ))}
          </ul>
          <div className="pt-4">
            <button
              type="button"
              onClick={clearTicked}
              className="relative flex h-[60px] w-full items-center justify-center gap-2 rounded-[19px] bg-[#53B175] px-6 text-lg font-semibold text-white shadow-sm transition-colors hover:bg-[#489E67] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#53B175] focus-visible:ring-offset-2 active:scale-[0.99]"
            >
              <Trash2 aria-hidden className="h-5 w-5" strokeWidth={2.25} />
              Clear ticked
              <span className="absolute right-4 rounded-md bg-[#489E67] px-2 py-0.5 text-xs font-semibold">
                {inTrolley.length}
              </span>
            </button>
          </div>
        </section>
      )}

      {toast && <Toast message={toast.message} tone={toast.tone} onClose={closeToast} />}
    </div>
  );
}

// --- Pieces ---------------------------------------------------------------------

function AddItemForm({
  name,
  note,
  fieldError,
  nameInput,
  onNameChange,
  onNoteChange,
  onSubmit,
}: {
  name: string;
  note: string;
  fieldError: string | null;
  nameInput: React.RefObject<HTMLInputElement | null>;
  onNameChange: (value: string) => void;
  onNoteChange: (value: string) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form onSubmit={onSubmit} noValidate className="space-y-3">
      <div className="space-y-1.5">
        <label htmlFor="list-name" className="sr-only">
          Add an item
        </label>
        <div className="relative">
          <ShoppingCart aria-hidden className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#181725]" strokeWidth={2} />
          <input
            ref={nameInput}
            id="list-name"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="Add an item, e.g. Milk"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={120}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? "list-name-error" : undefined}
            className={`${inputClass} ${fieldError ? "ring-2 ring-red-500" : ""}`}
          />
        </div>
        {fieldError && (
          <p id="list-name-error" className="px-1 text-sm font-medium text-red-700">
            {fieldError}
          </p>
        )}
      </div>
      <div className="flex gap-3">
        <div className="relative min-w-0 flex-1">
          <label htmlFor="list-note" className="sr-only">
            Note (optional)
          </label>
          <StickyNote aria-hidden className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#7C7C7C]" strokeWidth={2} />
          <input
            id="list-note"
            value={note}
            onChange={(e) => onNoteChange(e.target.value)}
            placeholder="Note, e.g. 2 packs"
            autoComplete="off"
            maxLength={60}
            className={inputClass}
          />
        </div>
        <button
          type="submit"
          aria-label="Add to the list"
          className="flex h-[52px] shrink-0 items-center justify-center gap-1.5 rounded-[17px] bg-[#53B175] px-5 text-base font-semibold text-white shadow-sm transition-colors hover:bg-[#489E67] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#53B175] focus-visible:ring-offset-2 active:scale-95"
        >
          <Plus aria-hidden className="h-6 w-6" strokeWidth={2.5} />
          <span className="hidden sm:inline">Add</span>
        </button>
      </div>
    </form>
  );
}

function SectionHeading({ id, title, count, action }: { id: string; title: string; count?: number; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 id={id} className="flex items-baseline gap-2 text-2xl font-bold tracking-tight text-[#181725]">
        {title}
        {count !== undefined && <span className="text-base font-medium text-[#7C7C7C]">{count}</span>}
      </h2>
      {action}
    </div>
  );
}

function SuggestionCard({ suggestion, onAdd }: { suggestion: ListSuggestion; onAdd: (s: ListSuggestion) => void }) {
  const finished = suggestion.status === "finished";
  return (
    <li className="w-[164px] shrink-0 snap-start">
      <div className="flex h-full flex-col rounded-[18px] border border-[#E2E2E2] bg-white p-4">
        <ItemTile name={suggestion.name} size="lg" />
        <p className="mt-4 line-clamp-2 break-words text-base font-bold leading-tight text-[#181725]">{suggestion.name}</p>
        <div className="mt-auto flex items-end justify-between gap-2 pt-4">
          <span className={`text-sm font-semibold ${finished ? "text-[#7C7C7C]" : "text-[#C97A26]"}`}>
            {finished ? "Finished" : "Running low"}
          </span>
          <button
            type="button"
            onClick={() => onAdd(suggestion)}
            aria-label={`Add ${suggestion.name} to the list (${finished ? "finished" : "running low"})`}
            className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-[17px] bg-[#53B175] text-white transition-colors hover:bg-[#489E67] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#53B175] focus-visible:ring-offset-2 active:scale-95"
          >
            <Plus aria-hidden className="h-6 w-6" strokeWidth={2.5} />
          </button>
        </div>
      </div>
    </li>
  );
}

function EmptyState({ allDone }: { allDone: boolean }) {
  return (
    <div className="flex flex-col items-center rounded-[18px] border border-[#E2E2E2] bg-white px-6 py-10 text-center">
      <span
        aria-hidden
        className={`flex h-20 w-20 items-center justify-center rounded-full ${allDone ? "bg-[#53B175] text-white" : "bg-[#F2F3F2] text-[#7C7C7C]"}`}
      >
        {allDone ? <Check className="h-10 w-10" strokeWidth={3} /> : <ShoppingBasket className="h-9 w-9" strokeWidth={1.75} />}
      </span>
      <p className="mt-5 text-xl font-bold text-[#181725]">{allDone ? "All done!" : "Your list is empty"}</p>
      <p className="mt-1 text-base text-[#7C7C7C]">
        {allDone ? "Everything's in the trolley. 🎉" : "Add what you need above."}
      </p>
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
    <li className={`flex items-start gap-1 py-4 transition-opacity ${pending ? "opacity-60" : ""}`}>
      <button
        type="button"
        role="checkbox"
        aria-checked={item.checked}
        disabled={pending}
        onClick={() => onCheck(item, !item.checked)}
        className="flex min-h-16 min-w-0 flex-1 items-center gap-4 rounded-[14px] text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#53B175] focus-visible:ring-offset-2 disabled:cursor-wait"
      >
        <ItemTile name={item.name} dimmed={item.checked} />
        <span className="min-w-0 flex-1">
          <span
            className={`block break-words text-base font-bold leading-snug ${item.checked ? "text-[#B3B3B3] line-through" : "text-[#181725]"}`}
          >
            {item.name}
          </span>
          {(item.note || pending) && (
            <span className="mt-0.5 block text-sm text-[#7C7C7C]">{pending ? "Adding…" : item.note}</span>
          )}
        </span>
        <span
          aria-hidden
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
            item.checked ? "border-[#53B175] bg-[#53B175] text-white" : "border-[#E2E2E2] bg-white text-transparent"
          }`}
        >
          <Check className="h-4 w-4" strokeWidth={3} />
        </span>
      </button>
      <button
        type="button"
        onClick={() => onRemove(item)}
        disabled={pending}
        aria-label={`Remove ${item.name}`}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#B3B3B3] transition-colors hover:bg-[#F2F3F2] hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#53B175] disabled:opacity-40"
      >
        <X aria-hidden className="h-5 w-5" strokeWidth={2.25} />
      </button>
    </li>
  );
}
