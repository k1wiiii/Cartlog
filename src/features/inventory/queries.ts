import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { InventoryCategory, InventoryStatus } from "./schema";

export type InventoryItem = {
  id: string;
  name: string;
  category: InventoryCategory;
  status: InventoryStatus;
  lastPurchasedDate: string | null; // YYYY-MM-DD
};

// The household's inventory, A to Z. RLS also limits it to households the
// signed-in user belongs to; householdId must come from the session.
export async function getInventory(householdId: string): Promise<InventoryItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_items")
    .select("id, name, category, status, last_purchased_date")
    .eq("household_id", householdId)
    .order("name", { ascending: true })
    .limit(1000);

  if (error) throw new Error(`Could not load the inventory: ${error.message}`);

  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category as InventoryCategory,
    status: row.status as InventoryStatus,
    lastPurchasedDate: row.last_purchased_date,
  }));
}
