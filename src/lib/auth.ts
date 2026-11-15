import "server-only";

import { cache } from "react";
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

// The caller's household, read through RLS (so it can only ever return a
// household the caller is a member of). MVP: one household per user.
export const getMyHousehold = cache(async (): Promise<Household | null> => {
  const user = await getCurrentUser();
  if (!user) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("household_members")
    .select("role, joined_at, households ( id, name )")
    .eq("user_id", user.id)
    .order("joined_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(`Could not load your household: ${error.message}`);
  if (!data) return null;

  const household = (Array.isArray(data.households) ? data.households[0] : data.households) as
    | { id: string; name: string }
    | null;
  if (!household) return null;

  return { id: household.id, name: household.name, role: data.role as Household["role"] };
});

// For pages inside the app: a signed-in user who belongs to a household.
export async function requireHousehold(): Promise<{ user: CurrentUser; household: Household }> {
  const user = await requireUser();
  const household = await getMyHousehold();
  if (!household) redirect("/setup");
  return { user, household };
}
