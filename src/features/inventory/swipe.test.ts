import { test } from "node:test";
import assert from "node:assert/strict";
import { clampOffset, lockAxis, swipeThreshold } from "./swipe";

test("a gesture is only claimed once it's clearly sideways; up/down is left to scrolling", () => {
  assert.equal(lockAxis(3, 4), null); // too small to tell
  assert.equal(lockAxis(-20, 6), "x");
  assert.equal(lockAxis(-9, 30), "y"); // a scroll with a little drift
  assert.equal(lockAxis(10, 10), "y"); // a tie goes to scrolling
});

test("letting go past 40% of the row (at most 120px) finishes it", () => {
  assert.equal(swipeThreshold(200), 80);
  assert.equal(swipeThreshold(375), 120);
  assert.equal(swipeThreshold(0), 0);
});

test("the row only slides left, and never past its own width", () => {
  assert.equal(clampOffset(40, 300), 0);
  assert.equal(clampOffset(-90, 300), -90);
  assert.equal(clampOffset(-500, 300), -300);
});
