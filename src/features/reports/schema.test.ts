import { test } from "node:test";
import assert from "node:assert/strict";
import {
  basisPointsToPercent,
  daysBetween,
  isRealDate,
  monthOf,
  presetsFor,
  reportRangeSchema,
  shiftMonth,
  spendingReportSchema,
} from "./schema";

test("month ranges, including leap years and year ends", () => {
  assert.deepEqual(monthOf("2026-11-15"), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(monthOf("2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(shiftMonth("2026-01-15", -1), { from: "2025-12-01", to: "2025-12-31" });
  assert.deepEqual(shiftMonth("2026-12-31", 1), { from: "2027-01-01", to: "2027-01-31" });
  const presets = presetsFor("2026-03-31");
  assert.deepEqual(presets.find((p) => p.key === "last-month"), { key: "last-month", label: "Last month", from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(presets.find((p) => p.key === "3-months"), { key: "3-months", label: "Last 3 months", from: "2026-01-01", to: "2026-03-31" });
});

test("dates must be real", () => {
  assert.equal(isRealDate("2026-02-29"), false);
  assert.equal(isRealDate("2028-02-29"), true);
  assert.equal(isRealDate("2026-13-01"), false);
  assert.equal(isRealDate("2026-1-1"), false);
  assert.equal(daysBetween("2026-01-01", "2026-12-31"), 364);
});

test("the range is checked, and can't carry a household", () => {
  assert.equal(reportRangeSchema.safeParse({ from: "2026-11-01", to: "2026-11-30" }).success, true);
  assert.equal(reportRangeSchema.safeParse({ from: "2026-11-30", to: "2026-11-01" }).success, false);
  assert.equal(reportRangeSchema.safeParse({ from: "1999-12-31", to: "2000-01-31" }).success, false);
  assert.equal(reportRangeSchema.safeParse({ from: "2000-01-01", to: "2030-12-31" }).success, false); // > 10 years
  assert.equal(reportRangeSchema.safeParse({ from: "2026-11-01", to: "2026-11-30", householdId: "x" }).success, false);
  assert.equal(reportRangeSchema.safeParse({ from: "2026-11-01'; drop table x;--", to: "2026-11-30" }).success, false);
});

test("report amounts must be digit strings, never numbers", () => {
  const good = {
    currency: "SGD",
    from: "2026-10-01",
    to: "2026-10-31",
    total_cents: "2792",
    purchase_count: 6,
    line_count: 6,
    by_category: [{ category: "adjustments", amount_cents: "-50", line_count: 1, share_bp: "-179" }],
    by_store: [{ store: null, amount_cents: "777", purchase_count: 1, share_bp: "2782" }],
    by_month: [{ month: "2026-10", amount_cents: "2792", purchase_count: 6 }],
  };
  const parsed = spendingReportSchema.parse(good);
  assert.equal(parsed.totalCents, "2792");
  // by_category (removed with inventory categories) is accepted and ignored.
  assert.equal("byCategory" in parsed, false);
  const { by_category: _dropped, ...withoutCategory } = good;
  void _dropped;
  assert.equal(spendingReportSchema.safeParse(withoutCategory).success, true);
  assert.equal(spendingReportSchema.safeParse({ ...good, total_cents: 27.92 }).success, false);
  assert.equal(spendingReportSchema.safeParse({ ...good, total_cents: "27.92" }).success, false);
});

test("shares become percentages with integer maths", () => {
  assert.equal(basisPointsToPercent(5605), "56.05%");
  assert.equal(basisPointsToPercent(0), "0.00%");
  assert.equal(basisPointsToPercent(10000), "100.00%");
  assert.equal(basisPointsToPercent(-179), "0.00%"); // clamped for bars
  assert.equal(basisPointsToPercent(12000), "100.00%");
});
