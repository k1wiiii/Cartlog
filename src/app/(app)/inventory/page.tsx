import type { Metadata } from "next";
import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { getInventory } from "@/features/inventory/queries";
import { InventoryList } from "@/features/inventory/inventory-list";

export const metadata: Metadata = { title: "Inventory" };

export default function InventoryPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">What&apos;s at home</h1>
        <p className="mt-1 text-base text-stone-600">Slide a status to update it for everyone: green = available, yellow = running low, grey = finished.</p>
      </div>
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
