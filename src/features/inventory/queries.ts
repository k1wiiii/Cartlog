import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { InventoryStatus } from "./schema";

export type InventoryItem = {
  id: string;
  name: string;
  status: InventoryStatus;
  lastPurchasedDate: string | null; // YYYY-MM-DD
  quantity: number; // how many at home (buying more adds to it)
  createdAt: string; // ISO timestamp, for "Date added" sorting
};

// The household's inventory (not deleted), in the order they arranged it. RLS also limits it to households the
// signed-in user belongs to; householdId must come from the session.
export async function getInventory(householdId: string): Promise<InventoryItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_items")
    .select("id, name, status, last_purchased_date, quantity, created_at")
    .eq("household_id", householdId)
    .is("deleted_at", null) // soft-deleted items stay in the table, hidden
    .order("sort_order", { ascending: true }) // the household's own order (drag and drop)
    .order("name", { ascending: true }) // ties A to Z
    .limit(1000);
  if (error) throw new Error(`Could not load the inventory: ${error.message}`);

  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status as InventoryStatus,
    lastPurchasedDate: row.last_purchased_date,
    quantity: Number(row.quantity), // numeric(10,3): exact enough as a number
    createdAt: row.created_at,
  }));
}
