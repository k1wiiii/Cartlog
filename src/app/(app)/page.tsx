import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { getInventory } from "@/features/inventory/queries";
import { InventoryList } from "@/features/inventory/inventory-list";

// Home is the household's inventory: what's at home, and its status.
//
// Pattern for every page in (app): the page itself renders instantly, and any
// per-user data loads inside a <Suspense> boundary with a skeleton fallback.
export default function HomePage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-stone-900">What&apos;s at home</h1>
      <Suspense fallback={<InventorySkeleton />}>
        <InventoryContent />
      </Suspense>
    </div>
  );
}

async function InventoryContent() {
  const { household } = await requireHousehold(); // household from the session, never the URL
  const items = await getInventory(household.id);
  return <InventoryList items={items} />;
}

function InventorySkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading">
      <div className="h-12 animate-pulse rounded-xl bg-stone-200" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-28 animate-pulse rounded-2xl bg-stone-200" />
      ))}
    </div>
  );
}
