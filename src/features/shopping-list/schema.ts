import { z } from "zod";

// Shared by the Server Actions (the real check) and the form (early hints).
// The database checks the same rules again.

// Collapse runs of spaces, trim, then check length and no control characters.
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

export const itemName = z
  .string({ error: "Enter an item name" })
  .max(500, { error: "Item names can be up to 120 characters" })
  .transform(tidy)
  .pipe(
    z
      .string()
      .min(1, { error: "Enter an item name" })
      .max(120, { error: "Item names can be up to 120 characters" })
      .regex(/^[^\p{Cc}]*$/u, { error: "Item name has characters that can't be used" }),
  );

export const itemNote = z
  .string()
  .max(500, { error: "Notes can be up to 60 characters" })
  .transform(tidy)
  .pipe(
    z
      .string()
      .max(60, { error: "Notes can be up to 60 characters" })
      .regex(/^[^\p{Cc}]*$/u, { error: "Note has characters that can't be used" }),
  )
  .transform((s) => (s === "" ? null : s))
  .nullish()
  .transform((s) => s ?? null);

// Note: none of these take a household id. The household always comes from
// the signed-in session; strictObject rejects any extra key a browser adds.
export const addItemSchema = z.strictObject({ name: itemName, note: itemNote });

export const setCheckedSchema = z.strictObject({
  itemId: z.uuid({ error: "Invalid item" }),
  checked: z.boolean({ error: "Invalid request" }),
});

export const itemIdSchema = z.strictObject({ itemId: z.uuid({ error: "Invalid item" }) });

export const inventoryItemIdSchema = z.strictObject({ inventoryItemId: z.uuid({ error: "Invalid item" }) });

export type ShoppingListItem = {
  id: string;
  name: string;
  note: string | null;
  checked: boolean;
  checkedAt: string | null;
  createdAt: string;
};

// Things at home that are running out and aren't on the list yet.
export type ListSuggestion = { inventoryItemId: string; name: string; status: "running_low" | "finished" };

// Same key the database uses for "the same item": case and spaces ignored.
export const nameKey = (name: string) => tidy(name).toLowerCase();
