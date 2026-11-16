import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { InventoryStatus } from "./schema";

export type InventoryItem = {
  id: string;
  name: string;
  status: InventoryStatus;
  lastPurchasedDate: string | null; // YYYY-MM-DD
};

// The household's inventory, in the order they arranged it. RLS also limits it to households the
// signed-in user belongs to; householdId must come from the session.
export async function getInventory(householdId: string): Promise<InventoryItem[]> {
  const supabase = await createClient();
  const select = (byOrder: boolean) => {
    let q = supabase.from("inventory_items").select("id, name, status, last_purchased_date").eq("household_id", householdId);
    // The household's own order (drag and drop); ties A to Z.
    if (byOrder) q = q.order("sort_order", { ascending: true });
    return q.order("name", { ascending: true }).limit(1000);
  };

  let { data, error } = await select(true);
  // Until the sort_order migration (20261129000000) has been run, that
  // column doesn't exist (42703): show the list A to Z instead of failing.
  if (error?.code === "42703") ({ data, error } = await select(false));
  if (error) throw new Error(`Could not load the inventory: ${error.message}`);

  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status as InventoryStatus,
    lastPurchasedDate: row.last_purchased_date,
  }));
}
