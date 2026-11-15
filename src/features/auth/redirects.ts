// Only allow redirects to paths on this site (prevents open-redirect attacks
// such as ?next=https://evil.example or ?next=//evil.example).
//
// Browsers ignore tabs and newlines inside URLs and treat "\" like "/", so
// "/<tab>/evil.example" or "/\evil.example" would become "//evil.example"
// (another site). Those characters are refused outright, and the result is
// re-checked by actually parsing it as a URL on this site.
export function safeNextPath(next: unknown, fallback = "/"): string {
  if (typeof next !== "string" || next.length > 2000) return fallback;
  if (/[\u0000-\u001F\u007F\\]/.test(next)) return fallback; // control characters, backslashes
  if (!next.startsWith("/") || next.startsWith("//")) return fallback;

  let url: URL;
  try {
    url = new URL(next, "http://this-site.invalid");
  } catch {
    return fallback;
  }
  if (url.origin !== "http://this-site.invalid") return fallback;
  if (/^\/(login|auth)(\/|$)/.test(url.pathname)) return fallback;
  return url.pathname + url.search + url.hash;
}
