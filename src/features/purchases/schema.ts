import { z } from "zod";
import { centsToInput, parseMoneyToCents } from "@/lib/money";
import { lineTotalCents } from "./calc";

// Strict validation for a manual purchase, run on the server before anything
// else happens. Amounts arrive as text the person typed ("12.35") and leave
// as integer cents (1235).

const MAX_CENTS = 99_999_999_999; // matches the database CHECK constraints
const QUANTITY_RE = /^\d{1,5}(\.\d{1,3})?$/; // up to 99999.999, 3 decimals
// A photo in the private receipts bucket: <household_id>/<yyyy>/<uuid>.<ext>
// (the server action also checks the household part matches the session).
export const RECEIPT_PATH_RE = /^[0-9a-f-]{36}\/\d{4}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

const money = (label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((value, ctx) => {
      const cents = parseMoneyToCents(value);
      if (cents === null || cents > MAX_CENTS) {
        ctx.addIssue({ code: "custom", message: `${label} must be an amount like 12.35` });
        return z.NEVER;
      }
      return cents;
    });

const optionalMoney = (label: string) =>
  z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((value, ctx) => {
      if (value === null || value === undefined || String(value).trim() === "") return null;
      const cents = parseMoneyToCents(value);
      if (cents === null || cents > MAX_CENTS) {
        ctx.addIssue({ code: "custom", message: `${label} must be an amount like 12.35` });
        return z.NEVER;
      }
      return cents;
    });

const quantity = z
  .union([z.string(), z.number()])
  .transform((value, ctx) => {
    const text = String(value).trim();
    if (!QUANTITY_RE.test(text) || Number(text) <= 0) {
      ctx.addIssue({ code: "custom", message: "Quantity must be more than 0 (up to 3 decimal places)" });
      return z.NEVER;
    }
    return text; // kept as text so Postgres NUMERIC receives it exactly
  });

const singleLine = (label: string, max: number) =>
  z
    .string({ error: `${label} is required` })
    .transform((s) => s.replace(/\s+/g, " ").trim())
    .pipe(
      z
        .string()
        .min(1, `${label} is required`)
        .max(max, `${label} must be ${max} characters or fewer`)
        // No control characters (tabs, newlines, etc. were collapsed above).
        .regex(/^[^\p{Cc}]*$/u, `${label} contains invalid characters`),
    );

// Today's date in the household's timezone, as YYYY-MM-DD.
export function todayIn(timeZone = "Asia/Singapore", now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function createPurchaseSchema(options: { today?: string } = {}) {
  const today = options.today ?? todayIn();

  const lineItem = z.strictObject({
    id: z.uuid().optional(), // present when editing an existing line
    name: singleLine("Item name", 200),
    quantity: quantity.default("1"),
    unitPrice: optionalMoney("Unit price"),
    lineTotal: money("Line total"), // as printed, before the discount
    discount: optionalMoney("Discount"), // taken off this line; blank = none
    // The item's text as printed on a scanned receipt, so the household can
    // remember the name chosen for it. Not stored with the purchase.
    receiptText: z.string().max(300).optional(),
  });

  return z
    // strictObject rejects unknown keys, so a client can't sneak in
    // household_id, created_by_user_id, etc.
    .strictObject({
      purchaseId: z.uuid().optional(), // present when editing
      clientRequestId: z.uuid().optional(), // required when creating
      store: singleLine("Store", 120),
      date: z.iso
        .date({ error: "Date must be a valid date (YYYY-MM-DD)" })
        .refine((d) => d >= "2000-01-01", "Date can't be before 2000")
        .refine((d) => d <= today, "Date can't be in the future"),
      total: money("Total").refine((cents) => cents > 0, "Total must be more than 0"),
      items: z.array(lineItem).min(1, "Add at least one item").max(200, "A purchase can have at most 200 items"),
      // Receipt photo this purchase was scanned from (only when creating).
      imageUrl: z.string().regex(RECEIPT_PATH_RE, "Invalid receipt photo").optional(),
      // true = the person confirmed this isn't a duplicate of an existing purchase.
      confirmDuplicate: z.boolean().optional(),
    })
    .superRefine((data, ctx) => {
      if (!data.purchaseId && !data.clientRequestId) {
        ctx.addIssue({ code: "custom", path: ["clientRequestId"], message: "Missing request id" });
      }
      if (data.purchaseId && data.imageUrl) {
        ctx.addIssue({ code: "custom", path: ["imageUrl"], message: "A purchase's photo can't be changed" });
      }
      data.items.forEach((item, i) => {
        // Never trust a total worked out by the browser: with a unit price,
        // the line total must be exactly quantity x price (rounded half up,
        // the same rule as the form and the database constraint).
        if (item.unitPrice !== null && lineTotalCents(item.quantity, centsToInput(item.unitPrice)) !== item.lineTotal) {
          ctx.addIssue({ code: "custom", path: ["items", i, "lineTotal"], message: "Line total must equal quantity × price" });
        }
        if (item.discount !== null && item.discount > item.lineTotal) {
          ctx.addIssue({ code: "custom", path: ["items", i, "discount"], message: "Discount can't be more than the item's price" });
        }
      });
      const ids = data.items.map((i) => i.id).filter(Boolean);
      if (new Set(ids).size !== ids.length) {
        ctx.addIssue({ code: "custom", path: ["items"], message: "The same item appears twice" });
      }
    });
}

export type PurchaseInput = z.input<ReturnType<typeof createPurchaseSchema>>;
export type ValidPurchase = z.output<ReturnType<typeof createPurchaseSchema>>;

// Correcting the ledger. Only the id of what to delete: no household (it
// comes from the session) and no amounts (the database recalculates the
// total itself, in integer cents). Unknown keys are rejected.
export const deleteLineItemSchema = z.strictObject({ lineItemId: z.uuid() });
export const deletePurchaseSchema = z.strictObject({
  purchaseId: z.uuid(),
  // Also soft-delete the inventory items this purchase added (and nothing
  // bought again since). The database decides which ones, within the
  // household from the session.
  alsoDeleteInventory: z.boolean().optional(),
});
