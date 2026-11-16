import "server-only";

import { createClient } from "@/lib/supabase/server";

export type DeletedItem = { id: string; name: string; deletedAt: string };
export type DeletedPurchase = {
  id: string;
  store: string | null;
  date: string; // YYYY-MM-DD
  currency: string;
  totalCents: number; // integer cents
  deletedAt: string;
};

// Most of each kind shown on the "Recently deleted" page.
export const TRASH_LIMIT = 100;

// The household's deleted inventory items, most recently deleted first.
// householdId must come from the session; RLS also limits the rows to
// households the signed-in person belongs to.
export async function getDeletedInventory(householdId: string): Promise<DeletedItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inventory_items")
    .select("id, name, deleted_at")
    .eq("household_id", householdId)
    .not("deleted_at", "is", null)
    .order("deleted_at", { ascending: false })
    .limit(TRASH_LIMIT);
  if (error) throw new Error(`Could not load deleted items: ${error.message}`);
  return (data ?? []).map((row) => ({ id: row.id, name: row.name, deletedAt: row.deleted_at as string }));
}

// The household's deleted purchases, most recently deleted first.
export async function getDeletedPurchases(householdId: string): Promise<DeletedPurchase[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("purchases")
    .select("id, store_name, purchase_date, currency, total_amount_cents, deleted_at")
    .eq("household_id", householdId)
    .not("deleted_at", "is", null)
    .order("deleted_at", { ascending: false })
    .limit(TRASH_LIMIT);
  if (error) throw new Error(`Could not load deleted purchases: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    store: row.store_name,
    date: row.purchase_date,
    currency: row.currency,
    totalCents: Number(row.total_amount_cents),
    deletedAt: row.deleted_at as string,
  }));
}
