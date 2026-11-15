import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { Card } from "@/components/ui";

// Placeholder home screen. Spending, low-stock items and quick actions come
// in the next phases.
//
// Pattern for every page in (app): the page itself renders instantly, and any
// per-user data loads inside a <Suspense> boundary with a skeleton fallback.
export default function HomePage() {
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <HomeContent />
    </Suspense>
  );
}

async function HomeContent() {
  const { household } = await requireHousehold();

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-stone-900">Welcome to {household.name}</h1>
      <Card>
        <p className="text-lg text-stone-700">
          You&apos;re signed in{household.role === "admin" ? " as the household admin" : ""}. Receipts,
          groceries, the shopping list and spending reports will appear here soon.
        </p>
      </Card>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="h-8 w-2/3 animate-pulse rounded-lg bg-stone-200" />
      <div className="h-24 animate-pulse rounded-2xl bg-stone-200" />
    </div>
  );
}
