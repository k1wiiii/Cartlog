import type { Metadata } from "next";
import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { getListSuggestions, getShoppingList } from "@/features/shopping-list/queries";
import { ShoppingList } from "@/features/shopping-list/shopping-list";

export const metadata: Metadata = { title: "Shopping list" };

export default function ShoppingListPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Shopping list</h1>
        <p className="mt-1 text-base text-stone-600">Shared with everyone in your household. Tap an item to tick it off.</p>
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <ShoppingListContent />
      </Suspense>
    </div>
  );
}

async function ShoppingListContent() {
  const { household } = await requireHousehold(); // household from the session, never the URL
  const items = await getShoppingList(household.id);
  const suggestions = await getListSuggestions(household.id, items);
  return <ShoppingList items={items} suggestions={suggestions} />;
}

function ListSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      <div className="h-36 animate-pulse rounded-2xl bg-stone-200" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-14 animate-pulse rounded-2xl bg-stone-200" />
      ))}
    </div>
  );
}
