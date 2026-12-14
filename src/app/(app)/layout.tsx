import { Fragment, Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { HouseholdMenu } from "@/components/household-menu";
import { MainNav } from "@/components/main-nav";
import { HouseholdMenuSkeleton, TitleSkeleton } from "@/components/skeletons";
import { getMyHouseholds, requireHousehold } from "@/features/auth/session";
import { signOut } from "@/features/auth/actions";

// Every page inside the (app) group requires a verified session AND a
// household. The proxy already redirects signed-out visitors, but this
// layout re-verifies with the Supabase Auth server before rendering anything
// private, so a request that slips past the proxy still cannot see content.
//
// The header shell (title and tabs) holds nothing private, so it renders at
// once. The household name and the page itself stream in after the session
// check, each in its own <Suspense>.

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-2">
          <Link href="/" className="shrink-0 rounded-lg py-1" aria-label="Cartlog home">
            {/* public/logo.png is 763×353 (basket + name); shown 48px tall. */}
            <Image src="/logo.png" alt="Cartlog" width={763} height={353} sizes="104px" loading="eager" className="h-12 w-auto" />
          </Link>
          <Suspense fallback={<HouseholdMenuSkeleton />}>
            <HouseholdMenuForSession />
          </Suspense>
        </div>
        <MainNav />
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        <Suspense fallback={<PageLoading />}>
          <AuthGate>{children}</AuthGate>
        </Suspense>
      </main>
    </div>
  );
}

// Nothing private is rendered until the session and household are verified.
async function AuthGate({ children }: { children: React.ReactNode }) {
  const { household } = await requireHousehold(); // redirects if needed
  // Keyed by household: switching households starts every page fresh, so
  // nothing typed or shown for one household carries over to another.
  return <Fragment key={household.id}>{children}</Fragment>;
}

async function HouseholdMenuForSession() {
  const { household } = await requireHousehold(); // cached: one check per request
  const households = await getMyHouseholds(); // cached too: the same query
  return (
    <HouseholdMenu
      householdName={household.name}
      role={household.role}
      activeId={household.id}
      households={households.map(({ id, name }) => ({ id, name }))}
      signOut={signOut}
    />
  );
}

function PageLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <TitleSkeleton />
      <div className="h-12 animate-pulse rounded-xl bg-stone-200" />
      <div className="h-64 animate-pulse rounded-2xl bg-stone-200" />
    </div>
  );
}
