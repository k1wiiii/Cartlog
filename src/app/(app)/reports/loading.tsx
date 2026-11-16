import { LedgerSkeleton, RangePickerSkeleton, ReportSummarySkeleton } from "@/components/skeletons";

export default function Loading() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Spending</h1>
        <p className="mt-1 text-base text-stone-600">What your household spent on groceries, from saved purchases.</p>
      </div>
      <div className="space-y-6">
        <RangePickerSkeleton />
        <ReportSummarySkeleton />
        <LedgerSkeleton />
      </div>
    </div>
  );
}
