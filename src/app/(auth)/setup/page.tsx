import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui";
import { getMyHousehold, requireUser } from "@/features/auth/session";
import { signOut } from "@/features/auth/actions";
import { SetupForm } from "@/features/household/setup-form";

export const metadata: Metadata = { title: "Create your household" };

export default function SetupPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
      <Suspense fallback={<p className="text-center text-lg text-stone-500">Loading…</p>}>
        <SetupContent />
      </Suspense>
    </main>
  );
}

// Verifies the session on the server before showing anything.
async function SetupContent() {
  const user = await requireUser();
  if (await getMyHousehold()) redirect("/");

  return (
    <>
      <div className="mb-6 text-center">
        <h1 className="text-3xl font-bold text-stone-900">Create your household</h1>
        <p className="mt-2 text-lg text-stone-600">
          A household keeps your family&apos;s groceries, shopping list and spending together. You&apos;ll be its
          admin.
        </p>
      </div>
      <Card>
        <SetupForm />
      </Card>
      <form action={signOut} className="mt-6 text-center">
        <p className="text-sm text-stone-500">Signed in as {user.email}</p>
        <button type="submit" className="mt-1 min-h-11 px-3 text-base font-medium text-emerald-800 underline">
          Sign out
        </button>
      </form>
    </>
  );
}
