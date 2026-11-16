import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Data Access Layer for authentication. Every private page and Server Action
// goes through these helpers. Never rely on client-side state for access.

export type CurrentUser = { id: string; email: string | null };
export type Household = { id: string; name: string; role: "admin" | "member" };

// Asks the Supabase Auth server to validate the session token, so a tampered
// or revoked cookie is rejected. Cached for the duration of one request.
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
});

export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

// Which household the app is showing, when someone belongs to several.
// Only a preference: the id is always checked against the person's own
// memberships (read through RLS) before it's used, so a forged or stale
// cookie can never select someone else's household. httpOnly, so page
// scripts can't read or change it.
export const ACTIVE_HOUSEHOLD_COOKIE = "cartlog-household";

// Every household the caller belongs to, oldest membership first. Read
// through RLS, so it can only ever return the caller's own memberships.
export const getMyHouseholds = cache(async (): Promise<Household[]> => {
  const user = await getCurrentUser();
  if (!user) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("household_members")
    .select("role, joined_at, households ( id, name )")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: true });

  if (error) throw new Error(`Could not load your household: ${error.message}`);

  return (data ?? []).flatMap((row) => {
    const h = (Array.isArray(row.households) ? row.households[0] : row.households) as { id: string; name: string } | null;
    return h ? [{ id: h.id, name: h.name, role: row.role as Household["role"] }] : [];
  });
});

// The household the app is showing: the one chosen in the header menu if the
// caller is (still) a member of it, otherwise their first household.
export const getMyHousehold = cache(async (): Promise<Household | null> => {
  const households = await getMyHouseholds();
  if (households.length === 0) return null;
  const chosen = (await cookies()).get(ACTIVE_HOUSEHOLD_COOKIE)?.value;
  return households.find((h) => h.id === chosen) ?? households[0];
});

// For pages inside the app: a signed-in user who belongs to a household.
export async function requireHousehold(): Promise<{ user: CurrentUser; household: Household }> {
  const user = await requireUser();
  const household = await getMyHousehold();
  if (!household) redirect("/setup");
  return { user, household };
}
