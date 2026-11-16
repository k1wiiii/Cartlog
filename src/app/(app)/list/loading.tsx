import { ShoppingListSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Shopping list</h1>
        <p className="mt-1 text-base text-stone-600">Shared with everyone in your household. Tap an item to tick it off.</p>
      </div>
      <ShoppingListSkeleton />
    </div>
  );
}
