"use client";

import Link from "next/link";
import { useEffect } from "react";

// Shared fallback for a page's error.tsx. Shows a friendly message (never the
// error's details, which in production are hidden by Next.js anyway) and a
// way to try again. `retry` re-fetches and re-renders the segment.
export function RouteError({ error, retry, what }: { error: unknown; retry: () => void; what: string }) {
  useEffect(() => {
    console.error(`[${what}]`, error);
  }, [error, what]);

  const digest = error instanceof Error && "digest" in error ? String((error as { digest?: string }).digest ?? "") : "";

  return (
    <div role="alert" className="space-y-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-black/5">
      <div aria-hidden className="text-5xl">😕</div>
      <h2 className="text-xl font-bold text-stone-900">We couldn&apos;t load the {what}</h2>
      <p className="text-base text-stone-600">Check your connection and try again. Nothing you saved has been lost.</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
        <button
          type="button"
          onClick={() => retry()}
          className="min-h-12 rounded-xl bg-emerald-700 px-5 text-base font-semibold text-white hover:bg-emerald-800"
        >
          Try again
        </button>
        <Link
          href="/"
          className="inline-flex min-h-12 items-center justify-center rounded-xl px-5 text-base font-semibold text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50"
        >
          Back to home
        </Link>
      </div>
      {digest && <p className="text-xs text-stone-400">Reference: {digest}</p>}
    </div>
  );
}
