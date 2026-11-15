import type { Metadata } from "next";
import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { todayIn } from "@/features/purchases/schema";
import { PurchaseForm } from "@/features/purchases/purchase-form";
import { randomId } from "@/lib/random-id";

export const metadata: Metadata = { title: "Add purchase" };

export default function NewPurchasePage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Add a purchase</h1>
        <p className="mt-1 text-base text-stone-600">Type in a receipt. You can fix it later if needed.</p>
      </div>
      <Suspense fallback={<FormSkeleton />}>
        <NewPurchaseContent />
      </Suspense>
    </div>
  );
}

async function NewPurchaseContent() {
  // Request-time: checks the session, and gives today's date and a fresh
  // request id (so a double-tapped Save can never create two purchases).
  await requireHousehold();
  return <PurchaseForm today={todayIn()} currency="SGD" initialRequestId={randomId()} />;
}

function FormSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="h-56 animate-pulse rounded-2xl bg-stone-200" />
      <div className="h-40 animate-pulse rounded-2xl bg-stone-200" />
    </div>
  );
}
