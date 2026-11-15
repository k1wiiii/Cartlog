import { centsToInput, parseMoneyToCents } from "../../lib/money";
import type { FieldFlags } from "../receipts/prefill";

// The purchase form's item rows, and how a scanned receipt is ADDED to them.
// Pure functions (no React), so they're unit tested in merge-scan.test.ts.

export type Row = {
  key: string; // "r0", "r1", ...
  name: string;
  quantity: string;
  price: string;
  discount: string; // taken off this line (blank = none)
  showDiscount: boolean; // the discount field is open
  receiptText?: string; // the item as printed on a scanned receipt (for remembering names)
};

export type ScanPrefill = {
  store: string;
  date: string;
  total: string;
  rows: Array<{ name: string; quantity: string; price: string; discount?: string; receiptText?: string }>;
  flags?: FieldFlags;
};

export const emptyRow = (key: string): Row => ({ key, name: "", quantity: "1", price: "", discount: "", showDiscount: false });

export const isBlank = (r: Row) =>
  r.name.trim() === "" && r.price.trim() === "" && r.discount.trim() === "" && ["", "1"].includes(r.quantity.trim());

const rowNumber = (key: string) => Number(key.slice(1)) || 0;

// The next free row key after these rows ("r0" if there are none).
export const keyAfter = (rows: Row[]) => `r${rows.reduce((max, r) => Math.max(max, rowNumber(r.key)), -1) + 1}`;

type FormState = { rows: Row[]; store: string; date: string; total: string; flags: FieldFlags };

/**
 * Adds a scanned receipt to what's already in the form:
 *  - items: the rows already there are kept (blank ones dropped) and the
 *    scanned rows are appended after them, with new keys;
 *  - store and date: taken from the receipt only if no store has been
 *    entered yet (the first receipt sets them; later ones don't overwrite);
 *  - total: if one was already entered, the receipt's total is ADDED to it
 *    (the new items are extra spending), with a note on the total field;
 *    if none was entered, the receipt's total is used.
 * Flags for the scanned rows move to their new keys. `freshKeys` lists the
 * flag keys this scan set, so the form can show them even if a field with
 * the same key was marked "looks right" earlier.
 */
export function mergeScan(current: FormState, scan: ScanPrefill): FormState & { freshKeys: string[] } {
  const kept = current.rows.filter((r) => !isBlank(r));
  const start = rowNumber(keyAfter(kept));
  const scanFlags = scan.flags ?? {};
  const flags: FieldFlags = {};

  // Flags of the rows that stay keep their keys.
  for (const [key, flag] of Object.entries(current.flags)) {
    if (kept.some((r) => key.startsWith(`${r.key}.`))) flags[key] = flag;
  }

  // Scanned rows, renumbered after the existing ones.
  const scanned: Row[] = scan.rows.map((r, i) => ({
    key: `r${start + i}`,
    name: r.name,
    quantity: r.quantity,
    price: r.price,
    discount: r.discount ?? "",
    showDiscount: Boolean(r.discount),
    ...(r.receiptText ? { receiptText: r.receiptText } : {}),
  }));
  for (const [key, flag] of Object.entries(scanFlags)) {
    const m = key.match(/^r(\d+)\.(\w+)$/);
    if (m) flags[`r${start + Number(m[1])}.${m[2]}`] = flag;
  }

  // Store and date: from the first receipt only.
  const takeHeader = current.store.trim() === "";
  const store = takeHeader ? scan.store : current.store;
  const date = takeHeader ? scan.date : current.date;
  for (const field of ["store", "date"] as const) {
    const flag = takeHeader ? scanFlags[field] : current.flags[field];
    if (flag) flags[field] = flag;
  }

  // Total: add this receipt's total to one already entered.
  let total = current.total;
  if (current.total.trim() === "") {
    total = scan.total;
    if (scanFlags.total) flags.total = scanFlags.total;
  } else {
    const before = parseMoneyToCents(current.total);
    const added = scan.total.trim() === "" ? null : parseMoneyToCents(scan.total);
    if (before !== null && added !== null) {
      total = centsToInput(before + added);
      flags.total = { message: `Added this receipt's ${scan.total} to the ${current.total} already entered`, required: false };
    } else if (added === null) {
      flags.total = { message: "Couldn't read this receipt's total; add it to the total yourself", required: true };
    } else if (current.flags.total) {
      flags.total = current.flags.total;
    }
  }

  const freshKeys = Object.keys(flags).filter((key) => flags[key] !== current.flags[key]);
  return { rows: [...kept, ...scanned], store, date, total, flags, freshKeys };
}
