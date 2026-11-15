import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseEnv } from "./env";

// Refreshes the Supabase session cookies (if the access token expired) and
// returns the verified user id, or null when there is no valid session.
export async function updateSession(request: NextRequest) {
  const { url, anonKey } = getSupabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        // Responses that set auth cookies must never be cached by a CDN.
        Object.entries(headers ?? {}).forEach(([key, value]) =>
          response.headers.set(key, value),
        );
      },
    },
  });

  // getClaims() verifies the JWT signature (via the project's signing keys, or
  // by asking the Auth server), so a forged or expired cookie is rejected.
  // Do not put code between createServerClient and this call.
  const { data, error } = await supabase.auth.getClaims();
  const userId = !error && typeof data?.claims?.sub === "string" ? data.claims.sub : null;

  return { response, userId };
}

// Copies refreshed session cookies onto a redirect, so they are not lost.
export function redirectWithCookies(request: NextRequest, from: NextResponse, pathname: string, search = "") {
  const target = request.nextUrl.clone();
  target.pathname = pathname;
  target.search = search;
  const redirect = NextResponse.redirect(target);
  from.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  ["cache-control", "expires", "pragma"].forEach((h) => {
    const v = from.headers.get(h);
    if (v) redirect.headers.set(h, v);
  });
  return redirect;
}
