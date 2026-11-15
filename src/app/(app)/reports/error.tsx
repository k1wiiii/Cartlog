"use client"; // Error boundaries must be Client Components

import { RouteError } from "@/components/route-error";

export default function ReportsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} what="spending report" />;
}
