"use client"; // Error boundaries must be Client Components

import { RouteError } from "@/components/route-error";

// Errors in any page inside the app. Rendered inside the app layout, so the
// header and navigation stay usable.
export default function InAppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} />;
}
