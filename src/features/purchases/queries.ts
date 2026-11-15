import "server-only";

import { createClient } from "@/lib/supabase/server";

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
  items: LedgerItem[];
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
    purchase_line_items: Array<{
      id: string;
      item_name: string;
      quantity: number | string;
      line_total_cents: number;
      discount_cents: number;
      sort_order: number;
    }>;
  };
  return ((data ?? []) as unknown as Row[]).map((p) => ({
    id: p.id,
    date: p.purchase_date,
    store: p.store_name,
    currency: p.currency,
    totalCents: Number(p.total_amount_cents),
    items: [...p.purchase_line_items]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((i) => ({
        id: i.id,
        name: i.item_name,
        quantity: String(i.quantity),
        paidCents: Number(i.line_total_cents) - Number(i.discount_cents),
      })),
  }));
}
