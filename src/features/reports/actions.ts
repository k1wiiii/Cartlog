"use server";

import { requireHousehold } from "@/features/auth/session";
import { createClient } from "@/lib/supabase/server";
import { reportRangeSchema, spendingReportSchema, type SpendingReport } from "./schema";

export type SpendingReportResult =
  | { ok: true; report: SpendingReport }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/**
 * The household's spending between two dates (inclusive).
 *
 * 1. Zod checks the range (real dates, start <= end, at most ~10 years)
 *    before the database is asked anything. The input has no household
 *    field; unknown keys are rejected.
 * 2. The household comes from the verified session (requireHousehold).
 * 3. spending_report() adds everything up in Postgres in integer cents /
 *    exact NUMERIC and returns each amount as a string of digits. It is
 *    SECURITY INVOKER (RLS applies to every row) and refuses a household the
 *    caller isn't a member of.
 * 4. The reply is validated with Zod too, so amounts are guaranteed to be
 *    digit strings: they are never turned into floating-point numbers.
 */
export async function getSpendingReport(input: unknown): Promise<SpendingReportResult> {
  const parsed = reportRangeSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) (fieldErrors[issue.path.join(".") || "form"] ??= []).push(issue.message);
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Choose a valid date range", fieldErrors };
  }
  const { from, to } = parsed.data;

  const { household } = await requireHousehold();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("spending_report", {
    p_household_id: household.id,
    p_from: from,
    p_to: to,
    p_currency: "SGD", // the app's currency; purchases in others aren't mixed in
  });

  if (error) {
    console.error("[reports] spending_report failed:", error.message);
    if (error.message.includes("invalid_date_range")) return { ok: false, error: "Choose a range of up to 10 years." };
    return { ok: false, error: "We couldn't load the report. Please try again." };
  }

  const report = spendingReportSchema.safeParse(data);
  if (!report.success) {
    console.error("[reports] unexpected report shape:", report.error.issues[0]);
    return { ok: false, error: "We couldn't load the report. Please try again." };
  }
  return { ok: true, report: report.data };
}
