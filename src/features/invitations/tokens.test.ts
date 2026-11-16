import { test } from "node:test";
import assert from "node:assert/strict";
import { inviteTokenFrom } from "./tokens";

const T = "ab".repeat(32); // 64 hex characters

test("an invite code is read from the code itself or a pasted invite link", () => {
  assert.equal(inviteTokenFrom(T), T);
  assert.equal(inviteTokenFrom(`  ${T.toUpperCase()}  `), T);
  assert.equal(inviteTokenFrom(`https://grocery-app-ten-chi.vercel.app/join/${T}`), T);
  assert.equal(inviteTokenFrom(`Join us: https://example.test/join/${T}?x=1`), T);
});

test("anything else isn't an invite code", () => {
  for (const bad of ["", "hello", T.slice(1), `${T}0`, `x${T}`, `/join/${T}z`, null, 42, `${T} `.repeat(20)]) {
    assert.equal(inviteTokenFrom(bad), null, String(bad).slice(0, 30));
  }
});
