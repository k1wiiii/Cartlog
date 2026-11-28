import { NextResponse, type NextRequest } from "next/server";
import { checkRequestBody } from "@/lib/request-limits";
import { contentSecurityPolicy, newNonce } from "@/lib/security-headers";
import { redirectWithCookies, updateSession } from "@/lib/supabase/proxy";

// Paths a signed-out visitor may open.
const PUBLIC_PATHS = ["/login", "/auth"];

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// First line of defence: refresh the session and send signed-out visitors to
// /login before any private page renders. Pages and Server Actions still
// re-check the session themselves (see src/features/auth/session.ts), and the database
// enforces household access with Row Level Security.
export async function proxy(request: NextRequest) {
  // Refuse oversized uploads first, before any session or database work
  // (denial of service by huge bodies).
  const size = checkRequestBody(
    request.method,
    request.nextUrl.pathname,
    request.headers.get("content-length"),
    request.headers.get("transfer-encoding"),
  );
  if (!size.ok) {
    return new NextResponse(size.message, { status: size.status, headers: { "Content-Type": "text/plain", Connection: "close" } });
  }

  // A fresh nonce for this request. Next.js reads it from the request's CSP
  // header and puts it on its own scripts; the browser gets the same policy.
  const csp = contentSecurityPolicy({
    isDev: process.env.NODE_ENV === "development",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    nonce: newNonce(),
  });

  const { response, userId } = await updateSession(request, { "content-security-policy": csp });
  response.headers.set("Content-Security-Policy", csp);
  const { pathname, search } = request.nextUrl;
  if (request.nextUrl.pathname === "/api/health") return NextResponse.next();

  if (!userId && !isPublic(pathname)) {
    const next = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return redirectWithCookies(request, response, "/login", next);
  }

  if (userId && pathname === "/login") {
    return redirectWithCookies(request, response, "/");
  }

  return response;
}

export const config = {
  matcher: [
    // Everything except static assets, images and the web app manifest (which
    // must load on the sign-in page too, so the app can be installed from it).
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
