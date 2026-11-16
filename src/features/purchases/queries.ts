import "server-only";

import { createClient } from "@/lib/supabase/server";
import { rankStoreNames } from "./store-names";

export type LedgerItem = {
  id: string;
  name: string;
  quantity: string; // as stored (NUMERIC), e.g. "1" or "0.456"
  paidCents: number; // line total - discount, integer cents
};

export type LedgerPurchase = {
  id: string;
  date: string; // YYYY-MM-DD
  store: string | null;
  currency: string;
  totalCents: number; // integer cents
  createdAt: string; // ISO timestamp: when it was saved
  items: LedgerItem[];
  // Inventory items this purchase added that are still there and haven't
  // been bought again since: what "also remove from my inventory" removes.
  addedItems?: string[];
};

// Most purchases shown at once; the range picker narrows it down.
export const LEDGER_LIMIT = 100;

// The household's purchases between two dates (newest first), with their
// items. householdId must come from the session; RLS also limits the rows to
// households the signed-in person belongs to. Amounts are bigint cents,
// capped below 10^11 by the tables, so they are exact as JavaScript numbers.
export async function getPurchases(householdId: string, from: string, to: string): Promise<LedgerPurchase[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("purchases")
    .select(
      "id, purchase_date, store_name, currency, total_amount_cents, created_at, " +
        "purchase_line_items (id, item_name, quantity, line_total_cents, discount_cents, sort_order)",
    )
    .eq("household_id", householdId)
    .is("deleted_at", null) // soft-deleted purchases stay in the table, hidden
    .gte("purchase_date", from)
    .lte("purchase_date", to)
    .order("purchase_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(LEDGER_LIMIT);

  if (error) throw new Error(`Could not load purchases: ${error.message}`);

  type Row = {
    id: string;
    purchase_date: string;
    store_name: string | null;
    currency: string;
    total_amount_cents: number;
    created_at: string;
    purchase_line_items: Array<{
      id: string;
      item_name: string;
      quantity: number | string;
      line_total_cents: number;
      discount_cents: number;
      sort_order: number;
    }>;
  };
  const list = (data ?? []) as unknown as Row[];
  const added = await getAddedItems(householdId, list.map((p) => p.id));
  return list.map((p) => ({
    id: p.id,
    date: p.purchase_date,
    store: p.store_name,
    currency: p.currency,
    totalCents: Number(p.total_amount_cents),
    createdAt: p.created_at,
    items: [...p.purchase_line_items]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((i) => ({
        id: i.id,
        name: i.item_name,
        quantity: String(i.quantity),
        paidCents: Number(i.line_total_cents) - Number(i.discount_cents),
      })),
    addedItems: added.get(p.id) ?? [],
  }));
}

// purchase id -> names of the inventory items it added (see above). One
// query for the whole page. Never throws: if it fails, the delete dialog
// just has nothing to offer removing.
async function getAddedItems(householdId: string, purchaseIds: string[]): Promise<Map<string, string[]>> {
  const byPurchase = new Map<string, string[]>();
  if (purchaseIds.length === 0) return byPurchase;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("inventory_items")
      .select("name, source_purchase_id")
      .eq("household_id", householdId)
      .is("deleted_at", null)
      .in("source_purchase_id", purchaseIds)
      .order("name");
    if (error) {
      console.error("[purchases] loading the items purchases added failed:", error.code);
      return byPurchase;
    }
    for (const row of (data ?? []) as Array<{ name: string; source_purchase_id: string }>) {
      byPurchase.set(row.source_purchase_id, [...(byPurchase.get(row.source_purchase_id) ?? []), row.name]);
    }
  } catch (e) {
    console.error("[purchases] loading the items purchases added failed:", e instanceof Error ? e.message : e);
  }
  return byPurchase;
}

// How many recent purchases the store suggestions are drawn from. Only the
// store_name column is read, so this stays a small, fast query.
const STORE_LOOKBACK = 1000;

/**
 * The household's stores for the "Store name" suggestions: each once, most
 * visited first (see rankStoreNames). PostgREST has no SELECT DISTINCT, so
 * this reads the store names of recent purchases (not deleted, not blank)
 * and de-duplicates them here, ignoring case and spacing.
 *
 * Never throws: suggestions are a convenience, and the page passes this
 * promise to the form without waiting for it, so a failure just means no
 * suggestions. householdId must come from the session; RLS applies too.
 */
export async function getStoreNames(householdId: string): Promise<string[]> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("purchases")
      .select("store_name")
      .eq("household_id", householdId)
      .is("deleted_at", null)
      .not("store_name", "is", null)
      .order("purchase_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(STORE_LOOKBACK);
    if (error) {
      console.error("[purchases] loading store names failed:", error.code);
      return [];
    }
    return rankStoreNames((data ?? []).map((row) => row.store_name as string | null));
  } catch (e) {
    console.error("[purchases] loading store names failed:", e instanceof Error ? e.message : e);
    return [];
  }
}
