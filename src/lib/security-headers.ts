// HTTP security headers for every response, used by next.config.ts.
// Kept in one place, as plain data, so they can be unit tested and audited.

export type HeaderOptions = {
  isDev: boolean;
  supabaseUrl: string | undefined; // NEXT_PUBLIC_SUPABASE_URL
};

export type CspOptions = HeaderOptions & {
  // A fresh, unguessable value for every request (see newNonce()).
  nonce: string;
};

// 128 random bits, base64. Generated per request in the proxy.
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

// The Supabase project's origin (scheme + host), or null if not configured /
// not a valid https URL (http is accepted only for a local Supabase).
export function supabaseOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) {
      return null;
    }
    return u.origin;
  } catch {
    return null;
  }
}

/**
 * Content-Security-Policy, built for each request by the proxy.
 *
 * Scripts: only those carrying this request's nonce run. Next.js adds the
 * nonce to its own <script> tags (it reads it from this header), and
 * 'strict-dynamic' lets those load the app's other chunks. A script injected
 * into a page (XSS) has no nonce, so it is blocked: no 'unsafe-inline', no
 * eval in production, no other origins.
 *
 * Development only: React needs eval for its error overlay.
 */
export function contentSecurityPolicy({ isDev, supabaseUrl, nonce }: CspOptions): string {
  if (!/^[A-Za-z0-9+/=]{16,64}$/.test(nonce)) throw new Error("Invalid CSP nonce");
  const supabase = supabaseOrigin(supabaseUrl);
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])],
    // Inline style attributes (e.g. a report bar's width) and Next.js's own
    // style tags. Styles can't run code; scripts stay strict.
    "style-src": ["'self'", "'unsafe-inline'"],
    // Receipt previews are local blob: URLs; Supabase serves stored images.
    "img-src": ["'self'", "blob:", "data:", ...(supabase ? [supabase] : [])],
    "font-src": ["'self'"],
    // The browser only talks to this site today; Supabase is listed so its
    // client could be used without loosening anything else.
    "connect-src": ["'self'", ...(supabase ? [supabase] : []), ...(isDev ? ["ws:"] : [])],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "media-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "frame-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!isDev) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

// The headers that are the same for every response (set in next.config.ts).
// The Content-Security-Policy is per request (it has a nonce), so the proxy
// sets it; see src/proxy.ts.
export function securityHeaders(options: HeaderOptions): Array<{ key: string; value: string }> {
  const headers = [
    // Older browsers that don't know CSP frame-ancestors.
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Full URLs (e.g. /join/<invite token>) are never sent to other sites.
    { key: "Referrer-Policy", value: "same-origin" },
    // Features this app never uses. The camera opens through the file
    // picker, which this doesn't affect.
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "X-DNS-Prefetch-Control", value: "off" },
  ];
  if (!options.isDev) {
    // HTTPS only, for two years, including subdomains. Not in development
    // (http://localhost) where it would be ignored anyway.
    headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  }
  return headers;
}
