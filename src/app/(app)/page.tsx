import Link from "next/link";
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
      <Link
        href="/purchases/new"
        className="flex min-h-16 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-5 text-lg font-semibold text-white shadow-sm hover:bg-emerald-800"
      >
        <span aria-hidden>🧾</span> Add a purchase
      </Link>
      <Card>
        <p className="text-lg text-stone-700">
          You&apos;re signed in{household.role === "admin" ? " as the household admin" : ""}. Use the{" "}
          <Link href="/list" className="font-medium text-emerald-800 underline">
            shopping list
          </Link>{" "}
          together, and see where the money goes in{" "}
          <Link href="/reports" className="font-medium text-emerald-800 underline">
            Spending
          </Link>
          .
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
