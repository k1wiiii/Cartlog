// Only allow redirects to paths on this site (prevents open-redirect attacks
// such as ?next=https://evil.example or ?next=//evil.example).
export function safeNextPath(next: unknown, fallback = "/"): string {
  if (typeof next !== "string") return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (next.startsWith("/login") || next.startsWith("/auth")) return fallback;
  return next;
}
