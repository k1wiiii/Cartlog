import "server-only";

import { headers } from "next/headers";

// The public address of the app, for links we send to people (sign-up
// confirmation, household invites). In production it MUST be configured:
// falling back to the request's Host header there would let a forged header
// put someone else's address into the links we email.
export async function getSiteUrl() {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("NEXT_PUBLIC_SITE_URL must be set in production");
  }
  // Fallback for local development only.
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
