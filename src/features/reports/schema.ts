import { z } from "zod";

// Dates are plain "YYYY-MM-DD" strings everywhere (the household's local
// calendar date, Asia/Singapore by default). All date maths here is integer
// arithmetic on year/month/day, never time-zone-sensitive Date parsing.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_RANGE_DAYS = 3660; // about 10 years; the database checks the same
export const EARLIEST_DATE = "2000-01-01";

export function isRealDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

export function daysInMonth(year: number, month: number): number {
  // Day 0 of the next month is the last day of this one (UTC, so no DST).
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// Whole days from a to b (b - a). Both must be real dates.
export function daysBetween(a: string, b: string): number {
  const toDay = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d) / 86_400_000; // exact: whole days in ms
  };
  return toDay(b) - toDay(a);
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

// The calendar month containing `date`: first and last day.
export function monthOf(date: string): { from: string; to: string } {
  const [y, m] = date.split("-").map(Number);
  return { from: iso(y, m, 1), to: iso(y, m, daysInMonth(y, m)) };
}

// The month `offset` months before/after the one containing `date`.
export function shiftMonth(date: string, offset: number): { from: string; to: string } {
  const [y, m] = date.split("-").map(Number);
  const index = y * 12 + (m - 1) + offset;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return { from: iso(year, month, 1), to: iso(year, month, daysInMonth(year, month)) };
}

export type RangePreset = { key: string; label: string; from: string; to: string };

export function presetsFor(today: string): RangePreset[] {
  const thisMonth = monthOf(today);
  const lastMonth = shiftMonth(today, -1);
  const threeMonths = { from: shiftMonth(today, -2).from, to: thisMonth.to };
  const year = today.slice(0, 4);
  return [
    { key: "this-month", label: "This month", ...thisMonth },
    { key: "last-month", label: "Last month", ...lastMonth },
    { key: "3-months", label: "Last 3 months", ...threeMonths },
    { key: "this-year", label: "This year", from: `${year}-01-01`, to: `${year}-12-31` },
  ];
}

const isoDate = z
  .string({ error: "Choose a date" })
  .regex(ISO_DATE, { error: "Dates must look like 2026-11-30" })
  .refine(isRealDate, { error: "That date doesn't exist" });

// The only input the report takes: a date range. NOT a household: that
// comes from the session. strictObject rejects any other key.
export const reportRangeSchema = z
  .strictObject({ from: isoDate, to: isoDate })
  .refine((r) => r.from >= EARLIEST_DATE, { error: "Reports start from the year 2000", path: ["from"] })
  .refine((r) => r.from <= r.to, { error: "The start date must be on or before the end date", path: ["to"] })
  .refine((r) => daysBetween(r.from, r.to) <= MAX_RANGE_DAYS, {
    error: "Choose a range of up to 10 years",
    path: ["to"],
  });

export type ReportRange = z.infer<typeof reportRangeSchema>;

// What spending_report() returns. Amounts are strings of digits (whole
// cents, possibly negative for adjustments): validated here, then only ever
// handled as BigInt or formatted as exact decimal strings.
const cents = z.string().regex(/^-?\d{1,30}$/);
const basisPoints = z.string().regex(/^-?\d{1,12}$/).transform(Number);

export const spendingReportSchema = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    from: isoDate,
    to: isoDate,
    total_cents: cents,
    purchase_count: z.number().int().nonnegative(),
    line_count: z.number().int().nonnegative(),
    by_category: z.array(
      z.object({ category: z.string(), amount_cents: cents, line_count: z.number().int(), share_bp: basisPoints }),
    ),
    by_store: z.array(
      z.object({
        store: z.string().nullable(),
        amount_cents: cents,
        purchase_count: z.number().int(),
        share_bp: basisPoints,
      }),
    ),
    by_month: z.array(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), amount_cents: cents, purchase_count: z.number().int() })),
  })
  .transform((r) => ({
    currency: r.currency,
    from: r.from,
    to: r.to,
    totalCents: r.total_cents,
    purchaseCount: r.purchase_count,
    lineCount: r.line_count,
    byCategory: r.by_category.map((c) => ({
      category: c.category,
      amountCents: c.amount_cents,
      lineCount: c.line_count,
      shareBp: c.share_bp,
    })),
    byStore: r.by_store.map((s) => ({
      store: s.store,
      amountCents: s.amount_cents,
      purchaseCount: s.purchase_count,
      shareBp: s.share_bp,
    })),
    byMonth: r.by_month.map((m) => ({ month: m.month, amountCents: m.amount_cents, purchaseCount: m.purchase_count })),
  }));

export type SpendingReport = z.output<typeof spendingReportSchema>;

// 5605 -> "56.05%", by integer maths. For bar widths and labels only.
export function basisPointsToPercent(bp: number): string {
  const clamped = Math.max(0, Math.min(10_000, Math.trunc(bp)));
  return `${Math.floor(clamped / 100)}.${String(clamped % 100).padStart(2, "0")}%`;
}
