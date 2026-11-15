import Link from "next/link";
import { Suspense } from "react";
import { requireHousehold } from "@/features/auth/session";
import { signOut } from "@/features/auth/actions";

// Every page inside the (app) group requires a verified session AND a
// household. The proxy already redirects signed-out visitors, but this
// layout re-verifies with the Supabase Auth server before rendering anything
// private, so a request that slips past the proxy still cannot see content.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <Suspense fallback={<AppLoading />}>
        <AuthGate>{children}</AuthGate>
      </Suspense>
    </div>
  );
}

async function AuthGate({ children }: { children: React.ReactNode }) {
  const { user, household } = await requireHousehold(); // redirects if needed

  return (
    <>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-lg font-bold text-stone-900">🛒 {household.name}</p>
            <p className="truncate text-sm text-stone-500">{user.email}</p>
          </div>
          <form action={signOut}>
            <button
              type="submit"
              className="min-h-11 rounded-xl px-4 text-base font-medium text-stone-700 ring-1 ring-stone-300 hover:bg-stone-50"
            >
              Sign out
            </button>
          </form>
        </div>
        <nav aria-label="Main" className="mx-auto flex max-w-3xl gap-1 overflow-x-auto whitespace-nowrap px-4 pb-2">
          <Link href="/" className="min-h-11 rounded-lg px-3 py-2.5 text-base font-medium text-stone-700 hover:bg-stone-100">
            Home
          </Link>
          <Link href="/purchases/new" className="min-h-11 rounded-lg px-3 py-2.5 text-base font-medium text-stone-700 hover:bg-stone-100">
            Add purchase
          </Link>
          <Link href="/purchases/scan" className="min-h-11 rounded-lg px-3 py-2.5 text-base font-medium text-stone-700 hover:bg-stone-100">
            Scan
          </Link>
          <Link href="/list" className="min-h-11 rounded-lg px-3 py-2.5 text-base font-medium text-stone-700 hover:bg-stone-100">
            List
          </Link>
          <Link href="/inventory" className="min-h-11 rounded-lg px-3 py-2.5 text-base font-medium text-stone-700 hover:bg-stone-100">
            Inventory
          </Link>
          <Link href="/reports" className="min-h-11 rounded-lg px-3 py-2.5 text-base font-medium text-stone-700 hover:bg-stone-100">
            Spending
          </Link>
          <Link href="/household" className="min-h-11 rounded-lg px-3 py-2.5 text-base font-medium text-stone-700 hover:bg-stone-100">
            Household
          </Link>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">{children}</main>
    </>
  );
}

function AppLoading() {
  return (
    <div className="flex flex-1 items-center justify-center p-10" role="status">
      <p className="text-lg text-stone-500">Loading your household…</p>
    </div>
  );
}
