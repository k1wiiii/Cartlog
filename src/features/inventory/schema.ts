import { z } from "zod";

// The allowed values, matching the CHECK constraints on inventory_items.
export const INVENTORY_STATUSES = ["available", "running_low", "finished"] as const;

export type InventoryStatus = (typeof INVENTORY_STATUSES)[number];

// updateItemStatus(itemId, newStatus): checked before any database query.
export const updateItemStatusSchema = z.strictObject({
  itemId: z.uuid({ error: "Invalid item" }),
  newStatus: z.enum(INVENTORY_STATUSES, { error: "Status must be available, running low or finished" }),
});

// Items to put into the inventory after a purchase is saved. Quantity is
// optional (1 if left out); the database adds it to an item with the same
// name (ignoring case and spacing) or adds a new item.
export const inventoryItemsSchema = z
  .array(
    z.strictObject({
      name: z
        .string()
        .transform((s) => s.replace(/\s+/g, " ").trim().slice(0, 120))
        .pipe(z.string().min(1).regex(/^[^\p{Cc}]*$/u)),
      quantity: z.number().positive().max(100_000).optional(),
    }),
  )
  .max(200);

// deleteInventoryItem({ itemId }): only the id, never a household.
export const deleteInventoryItemSchema = z.strictObject({
  itemId: z.uuid({ error: "Invalid item" }),
});

// reorderInventoryItems({ itemIds }): the household's items, top to bottom.
// Ids only (unique, at most 2000); the household comes from the session.
export const reorderInventorySchema = z.strictObject({
  itemIds: z
    .array(z.uuid({ error: "Invalid item" }))
    .min(1)
    .max(2000)
    .refine((ids) => new Set(ids).size === ids.length, { error: "An item appears twice" }),
});
