import { z } from "zod";

// The allowed values, matching the CHECK constraints on inventory_items.
export const INVENTORY_STATUSES = ["available", "running_low", "finished"] as const;
export const INVENTORY_CATEGORIES = ["pantry", "fridge", "freezer", "unassigned"] as const;

export type InventoryStatus = (typeof INVENTORY_STATUSES)[number];
export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

// updateItemStatus(itemId, newStatus): checked before any database query.
export const updateItemStatusSchema = z.strictObject({
  itemId: z.uuid({ error: "Invalid item" }),
  newStatus: z.enum(INVENTORY_STATUSES, { error: "Status must be available, running low or finished" }),
});

// Items to put into the inventory after a receipt is saved.
export const inventoryItemsSchema = z
  .array(
    z.strictObject({
      name: z
        .string()
        .transform((s) => s.replace(/\s+/g, " ").trim().slice(0, 120))
        .pipe(z.string().min(1).regex(/^[^\p{Cc}]*$/u)),
      category: z.enum(INVENTORY_CATEGORIES).optional(),
    }),
  )
  .max(200);

// updateItemCategory(itemId, newCategory): where the item is kept. Also
// sorts its spending in reports.
export const updateItemCategorySchema = z.strictObject({
  itemId: z.uuid({ error: "Invalid item" }),
  newCategory: z.enum(INVENTORY_CATEGORIES, { error: "Choose pantry, fridge, freezer or not sorted" }),
});
