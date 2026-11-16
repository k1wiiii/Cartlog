import { test } from "node:test";
import assert from "node:assert/strict";
import { feedbackSchema } from "./schema";

test("feedback is trimmed and must have 1–2000 characters", () => {
  assert.deepEqual(feedbackSchema.parse({ message: "  Great app  " }), { message: "Great app" });
  assert.equal(feedbackSchema.safeParse({ message: "   " }).success, false);
  assert.equal(feedbackSchema.safeParse({ message: "x".repeat(2001) }).success, false);
  assert.equal(feedbackSchema.safeParse({ message: "x".repeat(2000) }).success, true);
});

test("only the message is accepted (no user id from the browser)", () => {
  assert.equal(feedbackSchema.safeParse({ message: "hi", user_id: "someone" }).success, false);
  assert.equal(feedbackSchema.safeParse({}).success, false);
});
