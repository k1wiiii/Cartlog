"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { Alert, Button, Field } from "@/components/ui";
import { centsToInput, formatCents, parseMoneyToCents } from "@/lib/money";
import { randomId } from "@/lib/random-id";
import { fieldsInScreenOrder, itemsTotalCents, lineTotalCents, sumCents } from "./calc";
import { savePurchase, type DuplicatePurchase } from "./actions";
import { saveReceiptPurchase } from "@/features/receipts/actions";
import { formatDate } from "@/lib/format";
import type { FieldFlags } from "@/features/receipts/prefill";
import { emptyRow, isBlank, keyAfter, mergeScan, type Row } from "./merge-scan";
import { StoreCombobox } from "./store-combobox";

type Errors = Record<string, string>;

// A row's discount in cents: 0 if blank, null if it isn't a valid amount.
const discountCentsOf = (r: Row) => (r.discount.trim() === "" ? 0 : parseMoneyToCents(r.discount));

export type PurchaseFormInitial = {
  store: string;
  date: string;
  total: string;
  rows: Array<{ name: string; quantity: string; price: string; discount?: string; receiptText?: string }>;
  // Fields a receipt scan wasn't sure about ("store", "r0.price", ...).
  flags?: FieldFlags;
};

// A scanned receipt to ADD to what's already in the form (see PurchaseEntry).
// Each new scan has a new id; the form merges each id once.
export type ScanIncoming = { id: string; prefill: PurchaseFormInitial; receiptPath: string };

const fieldId = (key: string) => {
  const m = key.match(/^(r\d+)\.(\w+)$/);
  return m ? `item-${m[1]}-${m[2]}` : `field-${key}`;
};

const SAVE_BUTTON_ID = "purchase-save";

// Brings the first field with an error (in screen order) into view and puts
// the cursor in it. "items" (no rows filled in) goes to the Items heading.
function scrollToFirstError(errors: Errors, rowKeys: string[]) {
  const first = fieldsInScreenOrder(rowKeys).find((key) => errors[key]);
  if (!first) return;
  // After React has drawn the error messages, so the layout is final.
  requestAnimationFrame(() => {
    const el = document.getElementById(first === "items" ? "items-heading" : fieldId(first));
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    if (el instanceof HTMLInputElement) el.focus({ preventScroll: true });
  });
}

export function PurchaseForm({
  today,
  currency,
  initialRequestId,
  initial,
  imageUrl,
  incoming,
  onStartAnother,
  startAnotherLabel = "Add another purchase",
  storeNames,
}: {
  today: string;
  currency: string;
  initialRequestId: string;
  initial?: PurchaseFormInitial; // pre-filled values, e.g. from a scanned receipt
  imageUrl?: string; // the scanned receipt photo's path in the private bucket
  incoming?: ScanIncoming; // a scanned receipt to add to the rows already here
  onStartAnother?: () => void; // replaces the built-in "add another" reset
  startAnotherLabel?: string;
  storeNames?: Promise<string[]>; // the household's stores, for suggestions (arrives after the form shows)
}) {
  const [requestId, setRequestId] = useState(initialRequestId);
  const [store, setStore] = useState(initial?.store ?? "");
  const [date, setDate] = useState(initial?.date ?? today);
  const [total, setTotal] = useState(initial?.total ?? "");
  // Row keys are simple counters ("r0", "r1"...) so server and browser render
  // identical ids.
  const [rows, setRows] = useState<Row[]>(() =>
    initial && initial.rows.length > 0
      ? initial.rows.map((r, i) => ({ key: `r${i}`, ...r, discount: r.discount ?? "", showDiscount: Boolean(r.discount) }))
      : [emptyRow("r0")],
  );
  // The receipt photo this purchase will be saved with (the latest scan).
  const [receiptPath, setReceiptPath] = useState<string | undefined>(imageUrl);
  // Fields a scan wasn't sure about, and those the person has dealt with
  // (edited the field or tapped "Looks right").
  const [flags, setFlags] = useState<FieldFlags>(() => initial?.flags ?? {});
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  const markChecked = (...keys: string[]) =>
    setChecked((prev) => (keys.every((k) => prev.has(k)) ? prev : new Set([...prev, ...keys])));
  const flagFor = (key: string) => (checked.has(key) ? undefined : flags[key]);
  // Required flags still open, in the order they appear on screen.
  const openFlags = ["store", "date", "total", ...rows.flatMap((r) => ["name", "quantity", "price", "discount"].map((f) => `${r.key}.${f}`))]
    .filter((key) => flags[key]?.required && !checked.has(key));
  // Set when the server finds a purchase with the same store, date and total.
  const [duplicate, setDuplicate] = useState<DuplicatePurchase | "unknown" | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [flagsBlocked, setFlagsBlocked] = useState(false); // Save was tapped with flags still open
  const [saved, setSaved] = useState<{ store: string; totalCents: number; alreadySaved: boolean } | null>(null);
  const [isPending, startTransition] = useTransition();
  const submitting = useRef(false); // blocks a second tap before React re-renders

  // A new scan arrived: ADD its items after the ones already here (typed in,
  // or from an earlier scan) instead of replacing them. Done while rendering,
  // once per scan id (React's pattern for adjusting state to a new prop).
  const [mergedScanId, setMergedScanId] = useState<string | null>(null);
  if (incoming && incoming.id !== mergedScanId) {
    setMergedScanId(incoming.id);
    const merged = mergeScan({ rows, store, date, total, flags }, incoming.prefill);
    setRows(merged.rows);
    setStore(merged.store);
    setDate(merged.date);
    setTotal(merged.total);
    setFlags(merged.flags);
    // A flag this scan set must show, even if a field with the same key was
    // marked "looks right" before.
    setChecked((prev) => new Set([...prev].filter((key) => !merged.freshKeys.includes(key))));
    setReceiptPath(incoming.receiptPath);
    setErrors({});
    setFormError(null);
    setFlagsBlocked(false);
    setSaved(null);
    setDuplicate(null);
  }

  const money = (cents: number) => formatCents(cents, currency);

  // Live totals ---------------------------------------------------------------
  // Printed price of each line, and what was paid after its discount.
  const lineTotals = rows.map((r) => lineTotalCents(r.quantity, r.price));
  const lineDiscounts = rows.map(discountCentsOf);
  const paidTotals = lineTotals.map((line, i) => (line === null ? null : line - Math.min(line, lineDiscounts[i] ?? 0)));
  const itemsTotal = sumCents(paidTotals);
  const hasPricedItems = lineTotals.some((c) => c !== null);
  const totalCents = total.trim() === "" ? null : parseMoneyToCents(total);
  const difference = totalCents !== null && hasPricedItems ? totalCents - itemsTotal : 0;
  // The items' sum, shown greyed in the empty Total box (exact integer cents).
  const ghostCents = itemsTotalCents(rows);
  const ghost = ghostCents === null ? null : centsToInput(ghostCents);
  const showGhost = ghost !== null && total.trim() === "";

  function takeGhostTotal() {
    if (ghost === null) return;
    setTotal(ghost);
    markChecked("total");
  }

  // Tab in an empty Total (or one already equal to the items' sum) takes the
  // sum and jumps to Save. Shift+Tab and other keys behave as usual.
  function handleTotalKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Tab" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || ghostCents === null) return;
    if (total.trim() !== "" && totalCents !== ghostCents) return;
    const save = document.getElementById(SAVE_BUTTON_ID);
    if (!(save instanceof HTMLButtonElement) || save.disabled) return; // let Tab move on normally
    e.preventDefault();
    takeGhostTotal();
    save.focus();
  }

  // Row editing ---------------------------------------------------------------
  function updateRow(key: string, patch: Partial<Row>) {
    markChecked(...Object.keys(patch).map((field) => `${key}.${field}`));
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  function addRow() {
    const row = emptyRow(keyAfter(rows));
    setRows((prev) => [...prev, row]);
    // Focus the new row's name field once it renders.
    requestAnimationFrame(() => document.getElementById(`item-${row.key}-name`)?.focus());
  }
  function removeRow(key: string) {
    setRows((prev) => (prev.length === 1 ? [emptyRow(keyAfter(prev))] : prev.filter((r) => r.key !== key)));
  }

  // Submit --------------------------------------------------------------------
  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit(false);
  }

  // confirmDuplicate = true after the person says "save anyway".
  function submit(confirmDuplicate: boolean) {
    if (submitting.current || isPending) return;
    setDuplicate(null);

    // Quick checks so people get instant feedback; the server re-validates everything.
    const filled = rows.filter((r) => !isBlank(r));
    const local: Errors = {};
    if (!store.trim()) local.store = "Enter the store name";
    if (!date) local.date = "Choose the date";
    if (totalCents === null) local.total = "Enter the total, e.g. 12.35";
    if (filled.length === 0) local.items = "Add at least one item";
    filled.forEach((r) => {
      if (!r.name.trim()) local[`${r.key}.name`] = "Enter the item name";
      if (lineTotalCents(r.quantity || "1", r.price) === null) {
        if (lineTotalCents(r.quantity || "1", "0") === null) local[`${r.key}.quantity`] = "More than 0";
        else local[`${r.key}.price`] = "Enter a price, e.g. 3.45";
      }
      const discount = discountCentsOf(r);
      const line = lineTotalCents(r.quantity || "1", r.price);
      if (discount === null) local[`${r.key}.discount`] = "Enter an amount, e.g. 1.00";
      else if (line !== null && discount > line) local[`${r.key}.discount`] = "More than the item's price";
    });
    setErrors(local);
    setFormError(null);
    setFlagsBlocked(false);
    if (Object.keys(local).length > 0) {
      setFormError("Please check the highlighted fields.");
      scrollToFirstError(local, rows.map((r) => r.key));
      return;
    }
    if (openFlags.length > 0) {
      // Values the scan couldn't read must be looked at before saving.
      setFlagsBlocked(true);
      const first = document.getElementById(fieldId(openFlags[0]));
      first?.scrollIntoView({ behavior: "smooth", block: "center" });
      first?.focus({ preventScroll: true });
      return;
    }

    submitting.current = true;
    startTransition(async () => {
      try {
        const save = receiptPath ? saveReceiptPurchase : savePurchase;
        const result = await save({
          ...(receiptPath ? { imageUrl: receiptPath } : {}),
          ...(confirmDuplicate ? { confirmDuplicate: true } : {}),
          clientRequestId: requestId,
          store,
          date,
          total,
          items: filled.map((r) => ({
            name: r.name,
            quantity: r.quantity.trim() || "1",
            unitPrice: r.price,
            lineTotal: centsToInput(lineTotalCents(r.quantity || "1", r.price) ?? 0),
            discount: r.discount.trim(),
            ...(r.receiptText ? { receiptText: r.receiptText } : {}),
          })),
        });

        if (result.ok) {
          setSaved({ store: store.trim(), totalCents: totalCents ?? 0, alreadySaved: result.alreadySaved });
          return;
        }
        if (result.duplicateWarning) {
          setDuplicate(result.duplicate ?? "unknown");
          return;
        }

        // Map server field errors ("items.2.name") back onto the right rows.
        const mapped: Errors = {};
        for (const [path, messages] of Object.entries(result.fieldErrors ?? {})) {
          const m = path.match(/^items\.(\d+)\.(\w+)$/);
          if (m) {
            const row = filled[Number(m[1])];
            const field = ["name", "quantity", "discount"].includes(m[2]) ? m[2] : "price";
            if (row) mapped[`${row.key}.${field}`] = messages[0];
          } else {
            mapped[path] = messages[0];
          }
        }
        setErrors(mapped);
        setFormError(result.error);
        scrollToFirstError(mapped, rows.map((r) => r.key));
      } catch {
        setFormError("We couldn't reach the server. Check your connection and tap Save again.");
      } finally {
        submitting.current = false;
      }
    });
  }

  function startAnother() {
    if (onStartAnother) return onStartAnother();
    setRequestId(randomId()); // a new purchase needs a new request id
    setStore("");
    setDate(today);
    setTotal("");
    setRows([emptyRow("r0")]);
    setReceiptPath(undefined);
    setFlags({});
    setChecked(new Set());
    setErrors({});
    setFormError(null);
    setSaved(null);
    setDuplicate(null);
  }

  // Saved screen ----------------------------------------------------------------
  if (saved) {
    return (
      <div className="space-y-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-black/5" role="status">
        <div aria-hidden className="text-5xl">✅</div>
        <h2 className="text-2xl font-bold text-stone-900">Purchase saved</h2>
        <p className="text-lg text-stone-600">
          {saved.store} · {money(saved.totalCents)}
        </p>
        {saved.alreadySaved && (
          <p className="text-base text-stone-600">
            This was already saved earlier (for example, after a dropped connection), so it wasn&apos;t added twice.
          </p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button type="button" onClick={startAnother}>
            {startAnotherLabel}
          </Button>
          <Link
            href="/"
            className="inline-flex min-h-12 items-center justify-center rounded-xl px-5 text-base font-semibold text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50"
          >
            Back to home
          </Link>
        </div>
      </div>
    );
  }

  // Form ---------------------------------------------------------------------
  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5 pb-4">
      {formError ? (
        <Alert tone="error">{formError}</Alert>
      ) : flagsBlocked && openFlags.length > 0 ? (
        // Updates live, and disappears once every highlighted field is checked.
        <Alert tone="error">
          Please check {openFlags.length === 1 ? "the highlighted field" : `the ${openFlags.length} highlighted fields`}:
          fix {openFlags.length === 1 ? "it" : "them"}, or tap “Looks right”.
        </Alert>
      ) : null}

      <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 sm:p-6">
        <StoreCombobox
          id={fieldId("store")}
          label="Store name"
          value={store}
          stores={storeNames}
          onChange={(value) => {
            setStore(value);
            markChecked("store");
          }}
          warning={flagFor("store")?.message}
          onConfirm={flags.store?.required ? () => markChecked("store") : undefined}
          maxLength={120}
          placeholder="e.g. FairPrice"
          error={errors.store}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id={fieldId("date")}
            label="Date"
            type="date"
            value={date}
            max={today}
            min="2000-01-01"
            onChange={(e) => {
              setDate(e.target.value);
              markChecked("date");
            }}
            warning={flagFor("date")?.message}
            onConfirm={flags.date?.required ? () => markChecked("date") : undefined}
            error={errors.date}
          />
          <Field
            id={fieldId("total")}
            label={`Total amount (${currency})`}
            value={total}
            onChange={(e) => {
              setTotal(e.target.value);
              markChecked("total");
            }}
            warning={flagFor("total")?.message}
            onConfirm={flags.total?.required ? () => markChecked("total") : undefined}
            onKeyDown={handleTotalKeyDown}
            inputMode="decimal"
            autoComplete="off"
            placeholder={showGhost ? ghost : "0.00"}
            inputClassName={showGhost ? "pr-20 placeholder:text-gray-400" : ""}
            hint={
              showGhost
                ? `Greyed: the items add up to ${ghost}. Press Tab or tap Use to take it.`
                : "The total printed on the receipt"
            }
            error={errors.total}
            after={
              showGhost ? (
                <button
                  type="button"
                  onClick={takeGhostTotal}
                  aria-label={`Use ${money(ghostCents ?? 0)} as the total`}
                  className="absolute inset-y-0 right-1 my-auto h-10 rounded-lg px-3 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                >
                  Use
                </button>
              ) : null
            }
          />
        </div>
      </section>

      <section aria-labelledby="items-heading" className="space-y-3">
        <div className="flex items-baseline justify-between px-1">
          <h2 id="items-heading" className="text-lg font-semibold text-stone-900">
            Items
          </h2>
          <span className="text-sm text-stone-500">
            {rows.length} {rows.length === 1 ? "row" : "rows"}
          </span>
        </div>
        {errors.items ? <Alert tone="error">{errors.items}</Alert> : null}

        <ol className="space-y-3">
          {rows.map((row, index) => {
            const line = lineTotals[index];
            const discount = lineDiscounts[index];
            const discountKey = `${row.key}.discount`;
            return (
              <li key={row.key} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_6rem_8rem]">
                  <div className="col-span-2 sm:col-span-1">
                    <Field
                      id={`item-${row.key}-name`}
                      label={`Item ${index + 1}`}
                      value={row.name}
                      onChange={(e) => updateRow(row.key, { name: e.target.value })}
                      maxLength={200}
                      autoComplete="off"
                      placeholder="e.g. Fresh milk 1L"
                      error={errors[`${row.key}.name`]}
                      warning={flagFor(`${row.key}.name`)?.message}
                      onConfirm={flags[`${row.key}.name`]?.required ? () => markChecked(`${row.key}.name`) : undefined}
                    />
                  </div>
                  <Field
                    id={fieldId(`${row.key}.quantity`)}
                    label="Qty"
                    value={row.quantity}
                    onChange={(e) => updateRow(row.key, { quantity: e.target.value })}
                    inputMode="decimal"
                    autoComplete="off"
                    error={errors[`${row.key}.quantity`]}
                    warning={flagFor(`${row.key}.quantity`)?.message}
                    onConfirm={flags[`${row.key}.quantity`]?.required ? () => markChecked(`${row.key}.quantity`) : undefined}
                  />
                  <Field
                    id={fieldId(`${row.key}.price`)}
                    label="Price each"
                    value={row.price}
                    onChange={(e) => updateRow(row.key, { price: e.target.value })}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    error={errors[`${row.key}.price`]}
                    warning={flagFor(`${row.key}.price`)?.message}
                    onConfirm={flags[`${row.key}.price`]?.required ? () => markChecked(`${row.key}.price`) : undefined}
                  />
                </div>
                {row.showDiscount ? (
                  <div className="mt-3 flex items-end gap-2">
                    <div className="flex-1">
                      <Field
                        id={fieldId(discountKey)}
                        label="Discount"
                        value={row.discount}
                        onChange={(e) => updateRow(row.key, { discount: e.target.value })}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0.00"
                        hint="Promotion or discount taken off this item"
                        error={errors[discountKey]}
                        warning={flagFor(discountKey)?.message}
                        onConfirm={flags[discountKey]?.required ? () => markChecked(discountKey) : undefined}
                      />
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      updateRow(row.key, { showDiscount: true });
                      requestAnimationFrame(() => document.getElementById(fieldId(discountKey))?.focus());
                    }}
                    className="mt-2 min-h-11 rounded-lg px-1 text-base font-medium text-emerald-800 underline-offset-2 hover:underline"
                  >
                    + Add discount
                  </button>
                )}
                <div className="mt-3 flex items-center justify-between gap-3">
                  <p className="text-base text-stone-600">
                    {line !== null && discount ? (
                      <>
                        Paid:{" "}
                        <span className="font-semibold text-stone-900">{money(line - Math.min(line, discount))}</span>{" "}
                        <span className="text-sm text-stone-500">
                          ({money(line)} − {money(Math.min(line, discount))})
                        </span>
                      </>
                    ) : (
                      <>
                        Line total:{" "}
                        <span className="font-semibold text-stone-900">{line === null ? "—" : money(line)}</span>
                      </>
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => removeRow(row.key)}
                    aria-label={`Remove item ${index + 1}${row.name ? `: ${row.name}` : ""}`}
                    className="min-h-11 rounded-xl px-4 text-base font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-50"
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ol>

        <Button type="button" variant="secondary" onClick={addRow} className="w-full">
          + Add item
        </Button>
      </section>

      {/* Sticky summary + Save, always reachable with a thumb on phones. */}
      <div className="sticky bottom-0 -mx-4 space-y-3 border-t border-stone-200 bg-background/95 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
        <div className="flex items-center justify-between text-base">
          <span className="text-stone-600">Expected total (items)</span>
          <span className="text-lg font-bold text-stone-900" aria-live="polite">
            {money(itemsTotal)}
          </span>
        </div>

        {difference !== 0 ? (
          <div role="alert" className="space-y-2 rounded-xl bg-amber-50 px-4 py-3 text-amber-900 ring-1 ring-amber-300">
            <p className="text-base font-semibold">
              ⚠️ Total is {money(Math.abs(difference))} {difference > 0 ? "more" : "less"} than the items
            </p>
            <p className="text-sm">
              A discount, tax, or a missing item can cause this. You can still save.
            </p>
            <button
              type="button"
              onClick={() => setTotal(centsToInput(itemsTotal))}
              className="min-h-11 rounded-lg px-3 text-sm font-semibold text-amber-900 underline"
            >
              Use {money(itemsTotal)} as the total
            </button>
          </div>
        ) : totalCents !== null && hasPricedItems ? (
          <p className="text-sm font-medium text-emerald-800">✓ Items add up to the total</p>
        ) : null}

        {openFlags.length > 0 ? (
          <p className="text-base font-medium text-amber-800">
            ⚠️ {openFlags.length} highlighted {openFlags.length === 1 ? "field needs" : "fields need"} checking before you save
          </p>
        ) : null}

        {duplicate ? (
          <div role="alert" className="space-y-3 rounded-xl bg-amber-50 px-4 py-3 text-amber-950 ring-1 ring-amber-300">
            <p className="text-base font-semibold">⚠️ This may already be saved</p>
            <p className="text-sm">
              {duplicate === "unknown"
                ? "A purchase from the same store, on the same date, with the same total already exists."
                : `${duplicate.store ?? "A purchase"} · ${formatDate(duplicate.date)} · ${money(duplicate.totalCents)} was already added.`}{" "}
              Save this one too only if it&apos;s a separate purchase.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" onClick={() => submit(true)} disabled={isPending} className="sm:flex-1">
                Yes, save it anyway
              </Button>
              <Button type="button" variant="secondary" onClick={() => setDuplicate(null)} className="sm:flex-1">
                Don&apos;t save
              </Button>
            </div>
          </div>
        ) : null}

        <Button id={SAVE_BUTTON_ID} type="submit" disabled={isPending || duplicate !== null} aria-busy={isPending} className="w-full">
          {isPending ? (
            <span className="inline-flex items-center gap-2">
              <span aria-hidden className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              Saving…
            </span>
          ) : (
            "Save purchase"
          )}
        </Button>
      </div>
    </form>
  );
}
