import { LedgerSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Recently deleted</h1>
        <p className="mt-1 text-base text-stone-600">
          Deleted inventory items and purchases. Restore one to put it back for everyone in your household.
        </p>
      </div>
      <LedgerSkeleton />
    </div>
  );
}
