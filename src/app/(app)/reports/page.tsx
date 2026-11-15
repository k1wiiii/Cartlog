import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Alert } from "@/components/ui";
import { requireHousehold } from "@/features/auth/session";
import { todayIn } from "@/features/purchases/schema";
import { getSpendingReport } from "@/features/reports/actions";
import { basisPointsToPercent, monthOf, presetsFor, type SpendingReport } from "@/features/reports/schema";
import { formatDate } from "@/lib/format";
import { formatCents } from "@/lib/money";

export const metadata: Metadata = { title: "Spending" };

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

export default function ReportsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-stone-900">Spending</h1>
        <p className="mt-1 text-base text-stone-600">What your household spent on groceries, from saved purchases.</p>
      </div>
      <Suspense fallback={<ReportSkeleton />}>
        <ReportContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function ReportContent({ searchParams }: { searchParams: SearchParams }) {
  await requireHousehold(); // the household itself is looked up again inside the action, from the session

  const params = await searchParams;
  const today = todayIn();
  const thisMonth = monthOf(today);
  const asked = { from: first(params.from) ?? thisMonth.from, to: first(params.to) ?? thisMonth.to };

  // Only the date range comes from the URL. Never a household.
  let result = await getSpendingReport(asked);
  let notice: string | null = null;
  if (!result.ok && result.fieldErrors) {
    notice = `${result.error}. Showing this month instead.`;
    result = await getSpendingReport(thisMonth);
  }

  const presets = presetsFor(today);
  const range = result.ok ? { from: result.report.from, to: result.report.to } : asked;

  return (
    <div className="space-y-6">
      <RangePicker presets={presets} from={range.from} to={range.to} />
      {notice && <Alert tone="error">{notice}</Alert>}
      {result.ok ? <ReportView report={result.report} /> : <Alert tone="error">{result.error}</Alert>}
    </div>
  );
}

// Plain links and a GET form: works without JavaScript, and the range stays
// in the URL so it can be bookmarked or shared within the household.
function RangePicker({ presets, from, to }: { presets: ReturnType<typeof presetsFor>; from: string; to: string }) {
  const active = presets.find((p) => p.from === from && p.to === to)?.key;
  return (
    <div className="space-y-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
      <nav aria-label="Date range" className="flex gap-2 overflow-x-auto pb-1">
        {presets.map((p) => (
          <Link
            key={p.key}
            href={`/reports?from=${p.from}&to=${p.to}`}
            aria-current={active === p.key ? "page" : undefined}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-base font-medium ring-1 ${
              active === p.key
                ? "bg-emerald-700 text-white ring-emerald-700"
                : "bg-white text-stone-700 ring-stone-300 hover:bg-stone-50"
            }`}
          >
            {p.label}
          </Link>
        ))}
      </nav>
      <form method="get" action="/reports" className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="space-y-1">
          <span className="block text-sm font-medium text-stone-700">From</span>
          <input
            type="date"
            name="from"
            defaultValue={from}
            min="2000-01-01"
            required
            className="min-h-12 w-full rounded-xl bg-white px-3 text-base text-stone-900 ring-1 ring-stone-300 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium text-stone-700">To</span>
          <input
            type="date"
            name="to"
            defaultValue={to}
            min="2000-01-01"
            required
            className="min-h-12 w-full rounded-xl bg-white px-3 text-base text-stone-900 ring-1 ring-stone-300 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
        </label>
        <button
          type="submit"
          className="col-span-2 min-h-12 rounded-xl bg-white px-5 text-base font-semibold text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50 sm:col-span-1"
        >
          Show
        </button>
      </form>
    </div>
  );
}

const CATEGORY_LABELS: Record<string, { label: string; icon: string }> = {
  pantry: { label: "Pantry", icon: "🥫" },
  fridge: { label: "Fridge", icon: "🧊" },
  freezer: { label: "Freezer", icon: "❄️" },
  unassigned: { label: "Not sorted yet", icon: "📦" },
  unsorted: { label: "Not in inventory", icon: "🛍️" },
  adjustments: { label: "Bill discounts & other", icon: "🧾" },
};

function ReportView({ report }: { report: SpendingReport }) {
  const money = (cents: string) => formatCents(cents, report.currency);
  const sameDay = report.from === report.to;

  if (report.purchaseCount === 0) {
    return (
      <div className="space-y-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-black/5">
        <div aria-hidden className="text-5xl">🧾</div>
        <p className="text-lg text-stone-700">
          No purchases between {formatDate(report.from)} and {formatDate(report.to)}.
        </p>
        <Link
          href="/purchases/scan"
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-emerald-700 px-5 text-base font-semibold text-white hover:bg-emerald-800"
        >
          📷 Scan a receipt
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Total */}
      <section aria-labelledby="total-heading" className="rounded-2xl bg-emerald-800 p-6 text-white shadow-sm">
        <h2 id="total-heading" className="text-base font-medium text-emerald-100">
          Total spent · {sameDay ? formatDate(report.from) : `${formatDate(report.from)} – ${formatDate(report.to)}`}
        </h2>
        <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums">{money(report.totalCents)}</p>
        <p className="mt-1 text-base text-emerald-100">
          {report.purchaseCount} {report.purchaseCount === 1 ? "purchase" : "purchases"}
        </p>
      </section>

      {/* By category */}
      <Breakdown
        id="by-category"
        title="By category"
        rows={report.byCategory.map((c) => {
          const known = CATEGORY_LABELS[c.category] ?? { label: c.category, icon: "•" };
          return {
            key: c.category,
            label: `${known.icon} ${known.label}`,
            amount: money(c.amountCents),
            shareBp: c.shareBp,
            detail: c.category === "adjustments" ? "Receipt total minus its items" : `${c.lineCount} ${c.lineCount === 1 ? "item" : "items"}`,
            negative: c.amountCents.startsWith("-"),
          };
        })}
        footnote={
          <>
            Categories come from where items are kept in your{" "}
            <Link href="/inventory" className="font-medium text-emerald-800 underline">
              inventory
            </Link>
            . Sorting an item there updates past spending too.
          </>
        }
      />

      {/* By store */}
      <Breakdown
        id="by-store"
        title="By store"
        rows={report.byStore.map((s) => ({
          key: s.store ?? "(none)",
          label: s.store ?? "Store not recorded",
          amount: money(s.amountCents),
          shareBp: s.shareBp,
          detail: `${s.purchaseCount} ${s.purchaseCount === 1 ? "purchase" : "purchases"}`,
          negative: false,
        }))}
      />

      {/* By month, when the range covers more than one */}
      {report.byMonth.length > 1 && (
        <section aria-labelledby="by-month-heading" className="space-y-2">
          <h2 id="by-month-heading" className="px-1 text-lg font-semibold text-stone-900">
            By month
          </h2>
          <ul className="divide-y divide-stone-100 rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
            {report.byMonth.map((m) => (
              <li key={m.month} className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-base text-stone-800">{monthLabel(m.month)}</span>
                <span className="text-base font-semibold tabular-nums text-stone-900">{money(m.amountCents)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type BreakdownRow = { key: string; label: string; amount: string; shareBp: number; detail: string; negative: boolean };

function Breakdown({ id, title, rows, footnote }: { id: string; title: string; rows: BreakdownRow[]; footnote?: React.ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-2">
      <h2 id={`${id}-heading`} className="px-1 text-lg font-semibold text-stone-900">
        {title}
      </h2>
      <ul className="space-y-2">
        {rows.map((row) => {
          const percent = basisPointsToPercent(row.shareBp);
          return (
            <li key={row.key} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words text-base font-medium text-stone-900">{row.label}</span>
                <span className={`shrink-0 text-base font-semibold tabular-nums ${row.negative ? "text-emerald-700" : "text-stone-900"}`}>
                  {row.amount}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <div
                  className="h-2.5 flex-1 overflow-hidden rounded-full bg-stone-100"
                  role="img"
                  aria-label={row.negative ? "Reduces the total" : `${percent} of the total`}
                >
                  {!row.negative && <div className="h-full rounded-full bg-emerald-600" style={{ width: percent }} />}
                </div>
                <span className="w-16 shrink-0 text-right text-sm tabular-nums text-stone-500">{row.negative ? "—" : percent}</span>
              </div>
              <p className="mt-1 text-sm text-stone-500">{row.detail}</p>
            </li>
          );
        })}
      </ul>
      {footnote && <p className="px-1 text-sm text-stone-500">{footnote}</p>}
    </section>
  );
}

function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-SG", { month: "long", year: "numeric", timeZone: "UTC" }).format(Date.UTC(y, m - 1, 1));
}

function ReportSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="h-32 animate-pulse rounded-2xl bg-stone-200" />
      <div className="h-32 animate-pulse rounded-2xl bg-emerald-200" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl bg-stone-200" />
      ))}
    </div>
  );
}
