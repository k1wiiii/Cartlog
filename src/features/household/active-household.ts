"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getMyHouseholds, requireUser } from "@/features/auth/session";
import { rememberHousehold } from "./active-cookie";
import { inviteErrorMessage, inviteTokenFrom } from "@/features/invitations/tokens";

export type HouseholdActionResult = { ok: true; householdName: string } | { ok: false; error: string };

/**
 * Switch the app to another of the person's households. The id from the
 * browser is only accepted if it's one of THEIR memberships (read from the
 * database with their session, through RLS), so it can't open someone
 * else's household (no IDOR).
 */
export async function switchHousehold(input: unknown): Promise<HouseholdActionResult> {
  const parsed = z.strictObject({ householdId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "That household wasn't found." };

  await requireUser();
  const household = (await getMyHouseholds()).find((h) => h.id === parsed.data.householdId);
  if (!household) return { ok: false, error: "That household wasn't found." };

  await rememberHousehold(household.id);
  refresh(); // every page now loads this household's inventory, list and spending
  return { ok: true, householdName: household.name };
}

/**
 * Join another household with an invite code (or link). The database checks
 * the invite (exists, unexpired, unused, not cancelled) and adds the
 * membership in one transaction; then the app switches to that household.
 */
export async function joinHouseholdWithCode(input: unknown): Promise<HouseholdActionResult> {
  const parsed = z.strictObject({ code: z.string().max(500) }).safeParse(input);
  const token = parsed.success ? inviteTokenFrom(parsed.data.code) : null;
  if (!token) return { ok: false, error: "That code isn't valid. Paste the whole invite code or link." };

  await requireUser();
  const supabase = await createClient();
  const { data: householdId, error } = await supabase.rpc("accept_invitation", { p_token: token });
  if (error || typeof householdId !== "string") {
    if (error) console.error("[household] join failed:", error.code);
    return { ok: false, error: inviteErrorMessage(error?.message) };
  }

  const household = (await getMyHouseholds()).find((h) => h.id === householdId);
  if (!household) return { ok: false, error: "Something went wrong. Please try again." };

  await rememberHousehold(household.id);
  refresh();
  return { ok: true, householdName: household.name };
}
