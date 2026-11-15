import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Alert, Card } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { getCurrentUser, getMyHousehold } from "@/features/auth/session";
import { JoinForm } from "@/features/invitations/join-form";
import { isInviteToken } from "@/features/invitations/tokens";

export const metadata: Metadata = { title: "Join a household" };

type Invitation = {
  household_name: string;
  invited_by: string | null;
  expires_at: string;
  status: "valid" | "expired" | "used" | "revoked" | "already_member" | "in_other_household";
};

export default function JoinPage({ params }: PageProps<"/join/[token]">) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
      <Suspense fallback={<p className="text-center text-lg text-stone-500">Checking your invite…</p>}>
        <JoinContent params={params} />
      </Suspense>
    </main>
  );
}

async function JoinContent({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  // Signed-out visitors are sent to /login by the proxy and come back here
  // afterwards; this re-check is the server-side guarantee.
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/join/${token}`)}`);

  if (!isInviteToken(token)) return <Problem message="This invite link isn't valid. Check you copied the whole link." />;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_invitation", { p_token: token });
  if (error) return <Problem message="We couldn't check this invite. Please refresh to try again." />;

  const invite = (Array.isArray(data) ? data[0] : data) as Invitation | undefined;
  if (!invite) return <Problem message="This invite link isn't valid. Check you copied the whole link." />;

  if (invite.status === "already_member") redirect("/");

  const problems: Record<Exclude<Invitation["status"], "valid" | "already_member" | "in_other_household">, string> = {
    expired: "This invite link has expired. Ask your household admin for a new one.",
    used: "This invite link has already been used. Ask your household admin for a new one.",
    revoked: "This invite link was cancelled. Ask your household admin for a new one.",
  };
  if (invite.status !== "valid" && invite.status !== "in_other_household") {
    return <Problem message={problems[invite.status]} />;
  }

  const current = await getMyHousehold();

  return (
    <>
      <div className="mb-6 text-center">
        <div aria-hidden className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-700 text-3xl">
          🏠
        </div>
        <h1 className="text-3xl font-bold text-stone-900">Join {invite.household_name}</h1>
        <p className="mt-2 text-lg text-stone-600">
          {invite.invited_by ? `${invite.invited_by} invited you` : "You've been invited"} to share groceries, the
          shopping list and spending.
        </p>
      </div>
      <Card>
        {current ? (
          <Alert tone="error">
            You&apos;re already in &ldquo;{current.name}&rdquo;. For now each person can belong to one household.
          </Alert>
        ) : (
          <JoinForm token={token} householdName={invite.household_name} />
        )}
        <p className="mt-4 text-center text-sm text-stone-500">
          Signed in as {user.email} · link expires {formatDateTime(invite.expires_at)}
        </p>
      </Card>
    </>
  );
}

function Problem({ message }: { message: string }) {
  return (
    <Card>
      <h1 className="mb-3 text-2xl font-bold text-stone-900">Can&apos;t use this invite</h1>
      <Alert tone="error">{message}</Alert>
      <Link href="/" className="mt-4 inline-flex min-h-11 items-center text-base font-medium text-emerald-800 underline">
        Go to the app
      </Link>
    </Card>
  );
}
