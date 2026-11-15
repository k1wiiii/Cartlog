"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * The friendly "something went wrong" screen used by every error.tsx.
 *
 * Security: it NEVER renders anything from the error itself (no message, no
 * stack, no database or API details). In production Next.js already replaces
 * server errors with a generic one plus an opaque `digest`; this screen shows
 * only that digest as a reference code, which matches the full error in the
 * server logs and reveals nothing on its own.
 */
export function RouteError({ error, retry, what }: { error: unknown; retry: () => void; what?: string }) {
  useEffect(() => {
    // Browser console only (the user's own device). Server errors arrive here
    // already stripped to a digest in production.
    console.error("[error boundary]", error);
  }, [error]);

  const reference = referenceOf(error);

  return (
    <div role="alert" className="mx-auto max-w-md space-y-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-black/5">
      <div aria-hidden className="text-5xl">😕</div>
      <h2 className="text-xl font-bold text-stone-900">
        {what ? `We couldn't load the ${what}` : "Something went wrong"}
      </h2>
      <p className="text-base text-stone-600">
        Please try again. If you were saving something, check whether it was saved before entering it again.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
        <button
          type="button"
          onClick={() => retry()}
          className="min-h-12 rounded-xl bg-emerald-700 px-5 text-base font-semibold text-white hover:bg-emerald-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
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
      {reference && <p className="text-xs text-stone-400">Reference: {reference}</p>}
    </div>
  );
}

// Only Next.js's digest (a short hash), and only if it looks like one.
export function referenceOf(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("digest" in error)) return null;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === "string" && /^[\w-]{1,64}$/.test(digest) ? digest : null;
}
