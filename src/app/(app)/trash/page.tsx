import type { Metadata } from "next";
import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { getDeletedInventory, getDeletedPurchases } from "@/features/trash/queries";
import { TrashList } from "@/features/trash/trash-list";
import { LedgerSkeleton } from "@/components/skeletons";

export const metadata: Metadata = { title: "Recently deleted" };

export default function TrashPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Recently deleted</h1>
        <p className="mt-1 text-base text-stone-600">
          Deleted inventory items and purchases. Restore one to put it back for everyone in your household.
        </p>
      </div>
      <Suspense fallback={<LedgerSkeleton />}>
        <TrashContent />
      </Suspense>
    </div>
  );
}

async function TrashContent() {
  // The household comes from the verified session, never the URL.
  const { household } = await requireHousehold();
  const [items, purchases] = await Promise.all([getDeletedInventory(household.id), getDeletedPurchases(household.id)]);
  return <TrashList items={items} purchases={purchases} />;
}
