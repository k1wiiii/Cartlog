import Link from "next/link";

// Unknown addresses: a friendly page instead of the framework default.
// Says nothing about whether something exists for someone else.
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-black/5">
        <div aria-hidden className="text-5xl">🔎</div>
        <h1 className="text-2xl font-bold text-stone-900">Page not found</h1>
        <p className="text-base text-stone-600">This page doesn&apos;t exist, or the link is out of date.</p>
        <Link
          href="/"
          className="inline-flex min-h-12 items-center justify-center rounded-xl bg-emerald-700 px-5 text-base font-semibold text-white hover:bg-emerald-800"
        >
          Back to home
        </Link>
      </div>
    </main>
  );
}
