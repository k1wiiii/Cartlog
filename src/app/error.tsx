"use client"; // Error boundaries must be Client Components

import { RouteError } from "@/components/route-error";

// Catches unhandled errors on any page (and in the (app) layout's session
// check), inside the root layout. Shows a friendly message only.
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <RouteError error={error} retry={retry} />
    </main>
  );
}
