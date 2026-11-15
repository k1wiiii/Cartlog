import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { ScanForm } from "@/features/receipts/scan-form";
import { todayIn } from "@/features/purchases/schema";

export const metadata: Metadata = { title: "Scan receipt" };

export default function ScanReceiptPage() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Scan a receipt</h1>
        <p className="mt-1 text-base text-stone-600">
          Or{" "}
          <Link href="/purchases/new" className="font-medium text-emerald-800 underline">
            type it in yourself
          </Link>
          .
        </p>
      </div>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-stone-200" role="status" aria-label="Loading" />}>
        <ScanContent />
      </Suspense>
    </div>
  );
}

async function ScanContent() {
  await requireHousehold();
  return <ScanForm today={todayIn()} currency="SGD" />;
}
