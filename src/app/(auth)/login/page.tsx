import type { Metadata } from "next";
import { Suspense } from "react";
import { Card } from "@/components/ui";
import { LoginForm } from "@/features/auth/login-form";

export const metadata: Metadata = { title: "Sign in" };

// Public page. Signed-in visitors are redirected to "/" by src/proxy.ts.
export default function LoginPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
      <div className="mb-8 text-center">
        <div aria-hidden className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-700 text-3xl">
          🛒
        </div>
        <h1 className="text-3xl font-bold text-stone-900">Family Groceries</h1>
        <p className="mt-2 text-lg text-stone-600">What we have, what we need, what we spend.</p>
      </div>
      <Card>
        <Suspense fallback={<p className="text-stone-500">Loading…</p>}>
          <LoginForm />
        </Suspense>
      </Card>
    </main>
  );
}
