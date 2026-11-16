import type { Metadata } from "next";
import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { getListSuggestions, getShoppingList } from "@/features/shopping-list/queries";
import { ShoppingList } from "@/features/shopping-list/shopping-list";
import { ShoppingListSkeleton } from "@/components/skeletons";

export const metadata: Metadata = { title: "Shopping list" };

export default function ShoppingListPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Shopping list</h1>
        <p className="mt-1 text-base text-stone-600">Shared with everyone in your household. Tap an item to tick it off.</p>
      </div>
      <Suspense fallback={<ShoppingListSkeleton />}>
        <ShoppingListContent />
      </Suspense>
    </div>
  );
}

async function ShoppingListContent() {
  const { household } = await requireHousehold(); // household from the session, never the URL
  // Both queries run at the same time; the suggestions skip what's already
  // on the list once it arrives.
  const itemsPromise = getShoppingList(household.id);
  const [items, suggestions] = await Promise.all([itemsPromise, getListSuggestions(household.id, itemsPromise)]);
  return <ShoppingList items={items} suggestions={suggestions} />;
}
