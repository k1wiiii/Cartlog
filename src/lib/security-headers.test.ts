import { test } from "node:test";
import assert from "node:assert/strict";
import { contentSecurityPolicy, newNonce, securityHeaders, supabaseOrigin } from "./security-headers";
import { checkRequestBody, MAX_RECEIPT_BYTES, MAX_REQUEST_BODY } from "./request-limits";
import { referenceOf } from "../components/route-error";

const SUPABASE = "https://abcd1234.supabase.co";
const NONCE = "AAAAAAAAAAAAAAAAAAAAAA==";

const directive = (csp: string, name: string) =>
  csp.split("; ").find((d) => d.startsWith(`${name} `))?.slice(name.length + 1).split(" ") ?? [];

test("production CSP: only scripts with this request's nonce, no inline, no eval", () => {
  const csp = contentSecurityPolicy({ isDev: false, supabaseUrl: SUPABASE, nonce: NONCE });
  assert.deepEqual(directive(csp, "script-src"), ["'self'", `'nonce-${NONCE}'`, "'strict-dynamic'"]);
  assert.deepEqual(directive(csp, "object-src"), ["'none'"]);
  assert.deepEqual(directive(csp, "frame-ancestors"), ["'none'"]);
  assert.deepEqual(directive(csp, "base-uri"), ["'self'"]);
  assert.deepEqual(directive(csp, "form-action"), ["'self'"]);
  assert.ok(csp.includes("upgrade-insecure-requests"));
  assert.ok(!csp.includes("unsafe-eval"));
  assert.ok(!directive(csp, "script-src").includes("'unsafe-inline'"));
});

test("Supabase images are allowed, and nothing else from outside", () => {
  const csp = contentSecurityPolicy({ isDev: false, supabaseUrl: `${SUPABASE}/`, nonce: NONCE });
  assert.deepEqual(directive(csp, "img-src"), ["'self'", "blob:", "data:", SUPABASE]);
  assert.deepEqual(directive(csp, "connect-src"), ["'self'", SUPABASE]);
  assert.ok(!csp.includes("*"));
});

test("a bad or insecure Supabase URL is left out rather than loosening the policy", () => {
  assert.equal(supabaseOrigin("http://evil.example"), null);
  assert.equal(supabaseOrigin("not a url"), null);
  assert.equal(supabaseOrigin(undefined), null);
  assert.equal(supabaseOrigin("http://localhost:54321"), "http://localhost:54321");
  assert.deepEqual(directive(contentSecurityPolicy({ isDev: false, supabaseUrl: "javascript:alert(1)", nonce: NONCE }), "img-src"), ["'self'", "blob:", "data:"]);
});

test("the other security headers are present; HSTS only in production", () => {
  const prod = Object.fromEntries(securityHeaders({ isDev: false, supabaseUrl: SUPABASE }).map((h) => [h.key, h.value]));
  assert.equal(prod["X-Frame-Options"], "DENY");
  assert.equal(prod["X-Content-Type-Options"], "nosniff");
  assert.equal(prod["Referrer-Policy"], "same-origin");
  assert.match(prod["Strict-Transport-Security"], /max-age=63072000/);
  const dev = Object.fromEntries(securityHeaders({ isDev: true, supabaseUrl: SUPABASE }).map((h) => [h.key, h.value]));
  assert.equal(dev["Strict-Transport-Security"], undefined);
});

test("request size: 5 MB on the upload page, 1 MB elsewhere, and the size must be declared", () => {
  const five = MAX_REQUEST_BODY.bytes;
  assert.deepEqual(checkRequestBody("POST", "/purchases/scan", String(five), null), { ok: true });
  // The unified add-purchase page uploads photos too.
  assert.deepEqual(checkRequestBody("POST", "/purchases/new", String(five), null), { ok: true });
  assert.equal(checkRequestBody("POST", "/purchases/new", String(five + 1), null).ok, false);
  assert.equal(checkRequestBody("POST", "/purchases/scan", String(five + 1), null).ok, false);
  assert.equal(checkRequestBody("POST", "/list", String(1024 * 1024 + 1), null).ok, false);
  assert.deepEqual(checkRequestBody("POST", "/list", "2000", null), { ok: true });
  // Chunked bodies with no declared size, and nonsense sizes: refused.
  assert.deepEqual(checkRequestBody("POST", "/purchases/scan", null, "chunked"), { ok: false, status: 411, message: "Length Required" });
  assert.equal(checkRequestBody("POST", "/x", "-1", null).ok, false);
  assert.equal(checkRequestBody("POST", "/x", "1e9", null).ok, false);
  // GET requests don't carry bodies.
  assert.deepEqual(checkRequestBody("GET", "/purchases/scan", null, null), { ok: true });
  // A receipt photo plus multipart overhead fits well inside the cap.
  assert.ok(MAX_RECEIPT_BYTES + 64 * 1024 < five);
});

test("error screens only ever show Next.js's digest", () => {
  assert.equal(referenceOf({ digest: "3214567890" }), "3214567890");
  assert.equal(referenceOf(new Error("relation public.secret does not exist")), null);
  assert.equal(referenceOf({ digest: "<script>alert(1)</script>" }), null);
  assert.equal(referenceOf("boom"), null);
});

test("each request gets a different, well-formed nonce; bad ones are refused", () => {
  const a = newNonce();
  const b = newNonce();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9+/]{22}==$/);
  assert.throws(() => contentSecurityPolicy({ isDev: false, supabaseUrl: SUPABASE, nonce: "x'; script-src *" }));
  assert.throws(() => contentSecurityPolicy({ isDev: false, supabaseUrl: SUPABASE, nonce: "" }));
});

test("the fixed headers don't include a CSP (the proxy sets it, with the nonce)", () => {
  assert.equal(securityHeaders({ isDev: false, supabaseUrl: SUPABASE }).some((h) => h.key === "Content-Security-Policy"), false);
});
