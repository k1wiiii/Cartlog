import { InventorySkeleton } from "@/components/skeletons";

// Shown at once when you go to Home (and prefetched by the header links),
// while the inventory loads.
export default function Loading() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-stone-900">What&apos;s at home</h1>
      <InventorySkeleton />
    </div>
  );
}
