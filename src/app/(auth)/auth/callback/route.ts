import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/features/auth/redirects";

// Handles links from Supabase emails (sign-up confirmation etc.), using the
// PKCE `?code=` flow only. The older `?token_hash=` flow isn't used by this
// app's email templates, so it isn't accepted here.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const next = safeNextPath(searchParams.get("next"));
  const code = searchParams.get("code");

  let ok = false;
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  }

  // Always a same-site address: `next` is a checked path, never a full URL.
  const target = ok ? new URL(next, request.nextUrl.origin) : new URL("/login?error=link", request.nextUrl.origin);
  return NextResponse.redirect(target);
}
