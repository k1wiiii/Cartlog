"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { Alert, Button, Field } from "@/components/ui";
import { centsToInput, formatCents, parseMoneyToCents } from "@/lib/money";
import { randomId } from "@/lib/random-id";
import { lineTotalCents, sumCents } from "./calc";
import { savePurchase } from "./actions";

type Row = { key: string; name: string; quantity: string; price: string };
type Errors = Record<string, string>;

const emptyRow = (key: string): Row => ({ key, name: "", quantity: "1", price: "" });
const isBlank = (r: Row) => r.name.trim() === "" && r.price.trim() === "" && ["", "1"].includes(r.quantity.trim());

export function PurchaseForm({
  today,
  currency,
  initialRequestId,
}: {
  today: string;
  currency: string;
  initialRequestId: string;
}) {
  const [requestId, setRequestId] = useState(initialRequestId);
  const [store, setStore] = useState("");
  const [date, setDate] = useState(today);
  const [total, setTotal] = useState("");
  // Row keys are simple counters so server and browser render identical ids.
  const nextKey = useRef(1);
  const newRow = () => emptyRow(`r${nextKey.current++}`);
  const [rows, setRows] = useState<Row[]>(() => [emptyRow("r0")]);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ store: string; totalCents: number } | null>(null);
  const [isPending, startTransition] = useTransition();
  const submitting = useRef(false); // blocks a second tap before React re-renders

  const money = (cents: number) => formatCents(cents, currency);

  // Live totals ---------------------------------------------------------------
  const lineTotals = rows.map((r) => lineTotalCents(r.quantity, r.price));
  const itemsTotal = sumCents(lineTotals);
  const hasPricedItems = lineTotals.some((c) => c !== null);
  const totalCents = total.trim() === "" ? null : parseMoneyToCents(total);
  const difference = totalCents !== null && hasPricedItems ? totalCents - itemsTotal : 0;

  // Row editing ---------------------------------------------------------------
  function updateRow(key: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  function addRow() {
    const row = newRow();
    setRows((prev) => [...prev, row]);
    // Focus the new row's name field once it renders.
    requestAnimationFrame(() => document.getElementById(`item-${row.key}-name`)?.focus());
  }
  function removeRow(key: string) {
    setRows((prev) => (prev.length === 1 ? [newRow()] : prev.filter((r) => r.key !== key)));
  }

  // Submit --------------------------------------------------------------------
  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || isPending) return;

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
    });
    setErrors(local);
    setFormError(null);
    if (Object.keys(local).length > 0) {
      setFormError("Please check the highlighted fields.");
      return;
    }

    submitting.current = true;
    startTransition(async () => {
      try {
        const result = await savePurchase({
          clientRequestId: requestId,
          store,
          date,
          total,
          items: filled.map((r) => ({
            name: r.name,
            quantity: r.quantity.trim() || "1",
            unitPrice: r.price,
            lineTotal: centsToInput(lineTotalCents(r.quantity || "1", r.price) ?? 0),
          })),
        });

        if (result.ok) {
          setSaved({ store: store.trim(), totalCents: totalCents ?? 0 });
          return;
        }

        // Map server field errors ("items.2.name") back onto the right rows.
        const mapped: Errors = {};
        for (const [path, messages] of Object.entries(result.fieldErrors ?? {})) {
          const m = path.match(/^items\.(\d+)\.(\w+)$/);
          if (m) {
            const row = filled[Number(m[1])];
            const field = m[2] === "name" ? "name" : m[2] === "quantity" ? "quantity" : "price";
            if (row) mapped[`${row.key}.${field}`] = messages[0];
          } else {
            mapped[path] = messages[0];
          }
        }
        setErrors(mapped);
        setFormError(result.error);
      } catch {
        setFormError("We couldn't reach the server. Check your connection and tap Save again.");
      } finally {
        submitting.current = false;
      }
    });
  }

  function startAnother() {
    setRequestId(randomId()); // a new purchase needs a new request id
    setStore("");
    setDate(today);
    setTotal("");
    setRows([newRow()]);
    setErrors({});
    setFormError(null);
    setSaved(null);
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
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button type="button" onClick={startAnother}>
            Add another purchase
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
      {formError ? <Alert tone="error">{formError}</Alert> : null}

      <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 sm:p-6">
        <Field
          label="Store name"
          value={store}
          onChange={(e) => setStore(e.target.value)}
          maxLength={120}
          autoComplete="off"
          placeholder="e.g. FairPrice"
          error={errors.store}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Date"
            type="date"
            value={date}
            max={today}
            min="2000-01-01"
            onChange={(e) => setDate(e.target.value)}
            error={errors.date}
          />
          <Field
            label={`Total amount (${currency})`}
            value={total}
            onChange={(e) => setTotal(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            hint="The total printed on the receipt"
            error={errors.total}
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
                    />
                  </div>
                  <Field
                    label="Qty"
                    value={row.quantity}
                    onChange={(e) => updateRow(row.key, { quantity: e.target.value })}
                    inputMode="decimal"
                    autoComplete="off"
                    error={errors[`${row.key}.quantity`]}
                  />
                  <Field
                    label="Price each"
                    value={row.price}
                    onChange={(e) => updateRow(row.key, { price: e.target.value })}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    error={errors[`${row.key}.price`]}
                  />
                </div>
                <div className="mt-3 flex items-center justify-between gap-3">
                  <p className="text-base text-stone-600">
                    Line total:{" "}
                    <span className="font-semibold text-stone-900">{line === null ? "—" : money(line)}</span>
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

        <Button type="submit" disabled={isPending} aria-busy={isPending} className="w-full">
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
