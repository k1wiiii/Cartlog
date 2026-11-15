import type { Metadata } from "next";
import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { todayIn } from "@/features/purchases/schema";
import { PurchaseEntry } from "@/features/purchases/purchase-entry";
import { randomId } from "@/lib/random-id";

export const metadata: Metadata = { title: "Add purchase" };

// One page for both ways of adding a purchase: scan a receipt (default), or
// type it in (?mode=manual). The mode only picks the starting tab.
export default function NewPurchasePage({ searchParams }: PageProps<"/purchases/new">) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Add a purchase</h1>
        <p className="mt-1 text-base text-stone-600">
          Scan a receipt or type it in. You can mix both: scanned items are added to the ones you&apos;ve typed.
        </p>
      </div>
      <Suspense fallback={<FormSkeleton />}>
        <NewPurchaseContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function NewPurchaseContent({ searchParams }: Pick<PageProps<"/purchases/new">, "searchParams">) {
  // Request-time: checks the session, and gives today's date and a fresh
  // request id (so a double-tapped Save can never create two purchases).
  await requireHousehold();
  const { mode } = await searchParams;
  return (
    <PurchaseEntry
      today={todayIn()}
      currency="SGD"
      initialRequestId={randomId()}
      initialMode={mode === "manual" ? "manual" : "scan"}
    />
  );
}

function FormSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="h-14 animate-pulse rounded-2xl bg-stone-200" />
      <div className="h-56 animate-pulse rounded-2xl bg-stone-200" />
    </div>
  );
}
