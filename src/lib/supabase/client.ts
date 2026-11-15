"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseEnv } from "./env";

// Browser client for Client Components. The session lives in cookies (shared
// with the server), not in localStorage. Authorization decisions are never
// made from this client's state: the server and RLS enforce them.
export function createClient() {
  const { url, anonKey } = getSupabaseEnv();
  return createBrowserClient(url, anonKey);
}
