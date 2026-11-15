import "server-only";

import { createClient } from "@/lib/supabase/server";

// All reads go through RLS: they can only return rows of a household the
// signed-in user belongs to (and invites only to its admins).

export type Member = { userId: string; name: string; email: string | null; role: "admin" | "member"; joinedAt: string };
export type PendingInvite = { id: string; role: string; createdAt: string; expiresAt: string };

export async function getMembers(householdId: string): Promise<Member[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("household_members")
    .select("user_id, role, joined_at, users ( display_name, email )")
    .eq("household_id", householdId)
    .order("joined_at", { ascending: true });

  if (error) throw new Error(`Could not load members: ${error.message}`);

  return (data ?? []).map((m) => {
    const profile = (Array.isArray(m.users) ? m.users[0] : m.users) as
      | { display_name: string | null; email: string | null }
      | null;
    return {
      userId: m.user_id,
      name: profile?.display_name || profile?.email || "Member",
      email: profile?.email ?? null,
      role: m.role as Member["role"],
      joinedAt: m.joined_at,
    };
  });
}

export async function getPendingInvites(householdId: string): Promise<PendingInvite[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("invitations")
    .select("id, role, created_at, expires_at")
    .eq("household_id", householdId)
    .is("used_at", null)
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false });

  if (error) throw new Error(`Could not load invites: ${error.message}`);
  return (data ?? []).map((i) => ({ id: i.id, role: i.role, createdAt: i.created_at, expiresAt: i.expires_at }));
}
