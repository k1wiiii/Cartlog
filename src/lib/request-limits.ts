// Request size limits, shared by next.config.ts and the proxy.

const MB = 1024 * 1024;

// The largest request body the app accepts, anywhere: 5 MB.
export const MAX_REQUEST_BODY = { bytes: 5 * MB, label: "5mb" } as const;

// Every other request is small (forms, JSON). Only the add-purchase page
// uploads receipt photos (its Server Action posts to the page's own path),
// so everything else gets a much smaller allowance. /purchases/scan now
// redirects there, but stays listed for tabs still open on the old address.
export const MAX_SMALL_REQUEST_BODY = 1 * MB;
const UPLOAD_PATHS = ["/purchases/new", "/purchases/scan"];

// The receipt photo itself: below the 5 MB request cap (multipart adds a
// little) and below Vercel's 4.5 MB function request limit.
export const MAX_RECEIPT_BYTES = 4 * MB;

export type BodyCheck = { ok: true } | { ok: false; status: 411 | 413; message: string };

const METHODS_WITH_BODY = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Checks a request's declared size before anything reads its body.
 *  - Requests that can carry a body must say how big it is (Content-Length);
 *    a body sent without one (chunked) is refused with 411.
 *  - Over the limit for the path: 413.
 * The body itself is also counted by Next.js (serverActions.bodySizeLimit),
 * so lying in the header doesn't get more through.
 */
export function checkRequestBody(method: string, pathname: string, contentLength: string | null, transferEncoding: string | null): BodyCheck {
  if (!METHODS_WITH_BODY.has(method.toUpperCase())) return { ok: true };

  const limit = UPLOAD_PATHS.includes(pathname) ? MAX_REQUEST_BODY.bytes : MAX_SMALL_REQUEST_BODY;

  if (contentLength === null) {
    // A request with no body at all is fine (e.g. a form-less POST).
    if (transferEncoding === null) return { ok: true };
    return { ok: false, status: 411, message: "Length Required" };
  }
  if (!/^\d{1,15}$/.test(contentLength)) return { ok: false, status: 411, message: "Length Required" };
  if (Number(contentLength) > limit) return { ok: false, status: 413, message: "Payload Too Large" };
  return { ok: true };
}
