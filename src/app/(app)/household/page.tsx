import type { Metadata } from "next";
import { Suspense } from "react";
import { Card } from "@/components/ui";
import { requireHousehold } from "@/features/auth/session";
import { getMembers, getPendingInvites } from "@/features/household/queries";
import { InvitePanel } from "@/features/invitations/invite-panel";
import { revokeInvite } from "@/features/invitations/actions";
import { formatDate, formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Household" };

export default function HouseholdPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-stone-900">Household</h1>
      <Suspense fallback={<Skeleton />}>
        <HouseholdContent />
      </Suspense>
    </div>
  );
}

async function HouseholdContent() {
  const { user, household } = await requireHousehold();
  const isAdmin = household.role === "admin";
  const [members, invites] = await Promise.all([
    getMembers(household.id),
    isAdmin ? getPendingInvites(household.id) : Promise.resolve([]),
  ]);

  return (
    <>
      <Card>
        <h2 className="text-lg font-semibold text-stone-900">Members of {household.name}</h2>
        <ul className="mt-3 divide-y divide-stone-100">
          {members.map((m) => (
            <li key={m.userId} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate text-base font-medium text-stone-900">
                  {m.name}
                  {m.userId === user.id ? <span className="font-normal text-stone-500"> (you)</span> : null}
                </p>
                <p className="truncate text-sm text-stone-500">
                  {m.email} · joined {formatDate(m.joinedAt)}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ${
                  m.role === "admin" ? "bg-emerald-100 text-emerald-900" : "bg-stone-100 text-stone-700"
                }`}
              >
                {m.role === "admin" ? "Admin" : "Member"}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      {isAdmin ? (
        <Card>
          <h2 className="text-lg font-semibold text-stone-900">Invite someone</h2>
          <p className="mb-4 mt-1 text-base text-stone-600">
            Create a link and send it to a family member. They sign in (or create an account) and tap Join.
          </p>
          <InvitePanel householdName={household.name} />

          {invites.length > 0 ? (
            <div className="mt-6">
              <h3 className="text-base font-semibold text-stone-900">Unused invite links</h3>
              <ul className="mt-2 divide-y divide-stone-100">
                {invites.map((inv) => (
                  <li key={inv.id} className="flex items-center justify-between gap-3 py-3">
                    <p className="text-sm text-stone-600">
                      Created {formatDateTime(inv.createdAt)}
                      <br />
                      Expires {formatDateTime(inv.expiresAt)}
                    </p>
                    <form action={revokeInvite}>
                      <input type="hidden" name="invitationId" value={inv.id} />
                      <button
                        type="submit"
                        className="min-h-11 rounded-xl px-4 text-base font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-50"
                      >
                        Cancel
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
      ) : (
        <Card>
          <p className="text-base text-stone-600">Ask a household admin if you&apos;d like to invite someone.</p>
        </Card>
      )}
    </>
  );
}

function Skeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="h-40 animate-pulse rounded-2xl bg-stone-200" />
      <div className="h-32 animate-pulse rounded-2xl bg-stone-200" />
    </div>
  );
}
