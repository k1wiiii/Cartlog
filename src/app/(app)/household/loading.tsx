import { HouseholdSkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-stone-900">Household</h1>
      <HouseholdSkeleton />
    </div>
  );
}
