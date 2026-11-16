import { PurchaseEntrySkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Add a purchase</h1>
        <p className="mt-1 text-base text-stone-600">
          Scan a receipt or type it in. You can mix both: scanned items are added to the ones you&apos;ve typed.
        </p>
      </div>
      <PurchaseEntrySkeleton />
    </div>
  );
}
