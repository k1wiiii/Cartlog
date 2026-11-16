"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { Field } from "@/components/ui";
import { filterStoreNames } from "./store-names";

// "Store name" with suggestions from the household's past purchases: an
// accessible combobox (WAI-ARIA 1.2 pattern) on a plain text input, so any
// new store can still be typed.
//
//   * Tap or click the input: the list opens (and the keyboard, to type).
//   * Tap the arrow button: the list opens WITHOUT focusing the input, so on a
//     phone no keyboard pops up just to browse.
//   * The list scrolls by touch; an option is chosen on a tap (click), never
//     at the start of a touch, so scrolling never picks one. Choosing one
//     doesn't focus the input either.
//   * Keyboard: Down/Up move through the list, Enter picks, Escape closes.
//
// `stores` is a promise from the server (not awaited there), so the form
// shows at once and the suggestions arrive when ready.
export function StoreCombobox({
  value,
  onChange,
  stores,
  ...field
}: {
  value: string;
  onChange: (value: string) => void;
  stores?: Promise<string[]>;
} & Omit<ComponentProps<typeof Field>, "value" | "onChange" | "after">) {
  const [all, setAll] = useState<string[] | null>(stores ? null : []); // null = still loading
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1); // highlighted option (keyboard)
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;

  useEffect(() => {
    let live = true;
    stores?.then(
      (names) => live && setAll(names),
      () => live && setAll([]),
    );
    return () => {
      live = false;
    };
  }, [stores]);

  // An exact match (e.g. just picked) shows the whole list, so the arrow can
  // still be used to switch to another store.
  const exact = (all ?? []).some((s) => s.toLocaleLowerCase() === value.trim().toLocaleLowerCase());
  const options = all ? filterStoreNames(all, exact ? "" : value) : [];
  const hasList = all === null || all.length > 0;
  const expanded = open && hasList && (all === null || options.length > 0);

  // Close on a tap/click outside.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  // Keep the highlighted option in view.
  useEffect(() => {
    if (active >= 0) document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const pick = (name: string) => {
    onChange(name);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(e.key === "ArrowDown" ? 0 : options.length - 1);
        return;
      }
      if (options.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    } else if (e.key === "Enter" && expanded && active >= 0 && options[active]) {
      e.preventDefault(); // pick the option, don't submit the form
      pick(options[active]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation(); // don't also close a surrounding dialog
      setOpen(false);
      setActive(-1);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef}>
      <Field
        {...field}
        ref={inputRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
        autoComplete="off"
        autoCapitalize="words"
        enterKeyHint="next"
        inputClassName={hasList ? "pr-12" : ""}
        after={
          hasList && (
            <>
              <button
                type="button"
                tabIndex={-1} // the input already opens it from the keyboard
                aria-label={open ? "Hide your stores" : "Show your stores"}
                aria-expanded={expanded}
                aria-controls={listId}
                // Don't move focus to the button (or away from the input).
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setOpen((v) => !v);
                  setActive(-1);
                }}
                className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-stone-500 hover:text-stone-800"
              >
                <ChevronDown aria-hidden className={`size-5 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
              </button>
              <ul
                id={listId}
                role="listbox"
                aria-label="Your stores"
                hidden={!expanded}
                // A mouse press on the list mustn't blur the input (which
                // would close the list before the click lands).
                onMouseDown={(e) => e.preventDefault()}
                className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 touch-pan-y overflow-y-auto overscroll-contain rounded-xl bg-white p-1 shadow-lg ring-1 ring-black/10"
              >
                {all === null ? (
                  <li role="presentation" className="px-3 py-3 text-base text-stone-500">
                    Loading your stores…
                  </li>
                ) : (
                  options.map((name, i) => {
                    const selected = name.toLocaleLowerCase() === value.trim().toLocaleLowerCase();
                    return (
                      <li
                        key={name}
                        id={optionId(i)}
                        role="option"
                        aria-selected={selected}
                        onClick={() => pick(name)}
                        onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}
                        className={`flex min-h-11 cursor-pointer select-none items-center rounded-lg px-3 text-base ${
                          i === active ? "bg-emerald-50 text-emerald-900" : "text-stone-800"
                        } ${selected ? "font-semibold" : ""}`}
                      >
                        {name}
                      </li>
                    );
                  })
                )}
              </ul>
            </>
          )
        }
      />
    </div>
  );
}
