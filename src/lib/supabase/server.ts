import "server-only";

import { cookies } from "next/headers";
import { connection } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseEnv } from "./env";

// Server client for Server Components, Server Actions and Route Handlers.
// Create a new one per request: it reads the session from this request's cookies.
export async function createClient() {
  // Mark everything that uses Supabase as request-time only. Supabase reads
  // the clock (Date.now) to check token expiry, which Next.js does not allow
  // during prerendering or prefetching; connection() defers it to the request.
  await connection();
  const cookieStore = await cookies();
  const { url, anonKey } = getSupabaseEnv();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Components cannot write cookies. That is fine: the proxy
          // (src/proxy.ts) refreshes the session cookies on every request.
        }
      },
    },
  });
}
