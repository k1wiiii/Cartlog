import { test } from "node:test";
import assert from "node:assert/strict";
import { safeNextPath } from "./redirects";

test("keeps paths on this site", () => {
  assert.equal(safeNextPath("/"), "/");
  assert.equal(safeNextPath("/inventory"), "/inventory");
  assert.equal(safeNextPath("/join/abc123?x=1#top"), "/join/abc123?x=1#top");
});

test("refuses anything that a browser could send to another site", () => {
  const attacks = [
    "https://evil.example",
    "//evil.example",
    "/\t/evil.example", // tab: browsers drop it, leaving //evil.example
    "/\n/evil.example",
    "/\r/evil.example",
    "/\\evil.example", // backslash is read as a slash
    "/\\/evil.example",
    "\\\\evil.example",
    " /evil",
    "javascript:alert(1)",
    "evil.example",
  ];
  for (const next of attacks) {
    const safe = safeNextPath(next);
    assert.equal(safe, "/", JSON.stringify(next));
    assert.equal(new URL(safe, "http://localhost:3000").host, "localhost:3000", JSON.stringify(next));
  }
});

test("encoded characters stay inside the path", () => {
  for (const next of ["/%09/evil.example", "/%2F%2Fevil.example", "/%5Cevil.example"]) {
    assert.equal(new URL(safeNextPath(next), "http://localhost:3000").host, "localhost:3000", next);
  }
});

test("never sends people back to the login or auth pages, and handles junk", () => {
  assert.equal(safeNextPath("/login"), "/");
  assert.equal(safeNextPath("/auth/callback"), "/");
  assert.equal(safeNextPath("/login?next=/x", "/setup"), "/setup");
  assert.equal(safeNextPath("/loginx"), "/loginx");
  for (const junk of [null, undefined, 42, {}, "/" + "a".repeat(3000)]) assert.equal(safeNextPath(junk), "/");
});
