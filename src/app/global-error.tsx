"use client"; // Error boundaries must be Client Components

import "./globals.css";
import { useEffect } from "react";
import { Forum } from "next/font/google";
import { referenceOf } from "@/components/route-error";

// Same font as the rest of the app (this page replaces the root layout).
const forum = Forum({ variable: "--font-forum", weight: "400", subsets: ["latin"] });

// Last line of defence: an error in the root layout itself. It replaces the
// whole document, so it brings its own <html>, <body> and styles, and uses
// nothing that could fail again (no data, no other components' state).
//
// Like every error screen here it never shows the error's message or stack:
// only Next.js's opaque digest, which matches the full error in server logs.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error("[global error boundary]", error);
  }, [error]);

  const reference = referenceOf(error);

  return (
    <html lang="en" className={forum.variable}>
      <body className="flex min-h-screen items-center justify-center bg-stone-50 px-4 font-sans text-stone-900">
        <title>Something went wrong · Family Groceries</title>
        <main role="alert" className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-black/5">
          <div aria-hidden className="text-5xl">🛒</div>
          <h1 className="text-2xl font-bold">Something went wrong</h1>
          <p className="text-base text-stone-600">
            The app hit a problem it couldn&apos;t recover from. Please try again. Your saved groceries and purchases are safe.
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => retry()}
              className="min-h-12 rounded-xl bg-emerald-700 px-5 text-base font-semibold text-white hover:bg-emerald-800"
            >
              Try again
            </button>
            {/* A plain link (full page load), in case the app itself is stuck. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full reload is the point here */}
            <a
              href="/"
              className="inline-flex min-h-12 items-center justify-center rounded-xl px-5 text-base font-semibold text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50"
            >
              Reload the app
            </a>
          </div>
          {reference && <p className="text-xs text-stone-400">Reference: {reference}</p>}
        </main>
      </body>
    </html>
  );
}
