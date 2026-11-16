"use client"; // Error boundaries must be Client Components

import { RouteError } from "@/components/route-error";

export default function TrashError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} what="recently deleted items" />;
}
