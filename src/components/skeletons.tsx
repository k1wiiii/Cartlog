// Loading placeholders shaped like the content they stand in for, so the
// page doesn't jump when the data arrives. Used as <Suspense> fallbacks and
// in each route's loading.tsx (which also lets Next.js prefetch the shell of
// these dynamic pages, so tapping a tab shows something at once).
//
// Server-safe (no hooks). Screen readers hear "Loading" once per skeleton.

const pulse = "animate-pulse rounded bg-stone-200";

function Loading({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={className}>
      {children}
    </div>
  );
}

// A page title (and optional subtitle) while the page loads.
export function TitleSkeleton({ subtitle = false }: { subtitle?: boolean }) {
  return (
    <div aria-hidden className="space-y-2">
      <div className={`h-8 w-48 ${pulse} rounded-lg`} />
      {subtitle && <div className={`h-5 w-full max-w-sm ${pulse}`} />}
    </div>
  );
}

// Home: search box, item count, then the inventory table (Item | Status | list).
export function InventorySkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <Loading className="space-y-4">
      <div className={`h-12 ${pulse} rounded-xl`} />
      <div className={`h-4 w-16 ${pulse}`} />
      <div className="-mx-4 bg-white sm:mx-0 sm:rounded-2xl sm:ring-1 sm:ring-black/5">
        <div className="flex gap-6 border-b border-stone-200 px-4 py-2">
          <div className={`h-3 w-10 ${pulse}`} />
          <div className={`h-3 w-12 ${pulse}`} />
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 border-b border-stone-100 py-3 pr-4 pl-4">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className={`h-4 ${pulse}`} style={{ width: `${55 + ((i * 17) % 35)}%` }} />
              <div className={`h-3 w-24 ${pulse}`} />
            </div>
            {/* the three-way status slider */}
            <div className={`h-10 w-[120px] shrink-0 ${pulse} rounded-full`} />
          </div>
        ))}
      </div>
    </Loading>
  );
}

// Shopping list: suggestion tiles, then rows with a tick circle.
export function ShoppingListSkeleton() {
  return (
    <Loading className="space-y-8">
      <div className="space-y-4">
        <div className={`h-6 w-40 ${pulse}`} />
        <div className="-mx-4 flex gap-4 overflow-hidden px-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`h-[200px] w-[173px] shrink-0 ${pulse} rounded-[18px]`} />
          ))}
        </div>
      </div>
      <div className="space-y-2">
        <div className={`h-6 w-28 ${pulse}`} />
        <div className="divide-y divide-stone-200 border-y border-stone-200">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-4 py-4">
              <div className={`size-[70px] shrink-0 ${pulse} rounded-2xl`} />
              <div className="flex-1 space-y-2">
                <div className={`h-4 w-2/3 ${pulse}`} />
                <div className={`h-3 w-1/3 ${pulse}`} />
              </div>
              <div className={`size-7 shrink-0 ${pulse} rounded-full`} />
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}

// Add purchase: the Camera / Manual toggle, then the capture card.
export function PurchaseEntrySkeleton() {
  return (
    <Loading className="space-y-4">
      <div className={`h-14 ${pulse} rounded-2xl`} />
      <div className="space-y-4 rounded-2xl bg-white p-5 ring-1 ring-black/5">
        <div className={`mx-auto size-14 ${pulse} rounded-xl`} />
        {[0, 1, 2].map((i) => (
          <div key={i} className={`h-4 w-3/4 ${pulse}`} />
        ))}
        <div className={`h-14 ${pulse} rounded-xl`} />
      </div>
    </Loading>
  );
}

// Spending: the date pills and From/To form.
export function RangePickerSkeleton() {
  return (
    <Loading className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-black/5">
      <div className="flex gap-2 overflow-hidden">
        {[96, 80, 112, 88].map((w, i) => (
          <div key={i} className={`h-11 shrink-0 ${pulse} rounded-full`} style={{ width: w }} />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className={`h-16 ${pulse} rounded-xl`} />
        <div className={`h-16 ${pulse} rounded-xl`} />
      </div>
    </Loading>
  );
}

// Spending: the green total card, then a breakdown with bars.
export function ReportSummarySkeleton() {
  return (
    <Loading className="space-y-6">
      <div className="space-y-3 rounded-2xl bg-emerald-700/80 p-5">
        <div className="h-4 w-32 animate-pulse rounded bg-emerald-200/60" />
        <div className="h-9 w-40 animate-pulse rounded bg-emerald-200/60" />
        <div className="h-4 w-24 animate-pulse rounded bg-emerald-200/60" />
      </div>
      <div className="space-y-3">
        <div className={`h-6 w-28 ${pulse}`} />
        {[70, 40].map((bar, i) => (
          <div key={i} className="space-y-2 rounded-2xl bg-white p-4 ring-1 ring-black/5">
            <div className="flex justify-between">
              <div className={`h-4 w-32 ${pulse}`} />
              <div className={`h-4 w-16 ${pulse}`} />
            </div>
            <div className="h-2.5 rounded-full bg-stone-100">
              <div className="h-full animate-pulse rounded-full bg-stone-200" style={{ width: `${bar}%` }} />
            </div>
          </div>
        ))}
      </div>
    </Loading>
  );
}

// Spending: the purchases list (store, date, total).
export function LedgerSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Loading className="space-y-3">
      <div className={`h-6 w-28 ${pulse}`} />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-4 py-3 ring-1 ring-black/5">
          <div className="flex-1 space-y-1.5">
            <div className={`h-4 w-40 ${pulse}`} />
            <div className={`h-3 w-28 ${pulse}`} />
          </div>
          <div className={`h-5 w-16 ${pulse}`} />
        </div>
      ))}
    </Loading>
  );
}

// Household: the members card.
export function HouseholdSkeleton() {
  return (
    <Loading className="space-y-6">
      <div className="space-y-3 rounded-2xl bg-white p-5 ring-1 ring-black/5">
        <div className={`h-6 w-56 ${pulse}`} />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center justify-between gap-3 py-2">
            <div className="flex-1 space-y-1.5">
              <div className={`h-4 w-36 ${pulse}`} />
              <div className={`h-3 w-52 ${pulse}`} />
            </div>
            <div className={`h-7 w-20 ${pulse} rounded-full`} />
          </div>
        ))}
      </div>
    </Loading>
  );
}

// The household name button in the header.
export function HouseholdMenuSkeleton() {
  return <div role="status" aria-label="Loading" className={`h-11 w-36 ${pulse} rounded-xl`} />;
}
