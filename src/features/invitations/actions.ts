"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSiteUrl } from "@/lib/site-url";
import { getMyHousehold, requireHousehold, requireUser } from "@/features/auth/session";
import { inviteErrorMessage, isInviteToken } from "./tokens";

export type CreateInviteState = { error?: string; link?: string; expiresAt?: string };

// Admin creates a single-use invite link for THEIR household.
// The household comes from the verified session on the server, never from the
// form, so a user cannot create invites for someone else's household.
export async function createInvite(_prev: CreateInviteState, _formData: FormData): Promise<CreateInviteState> {
  const { household } = await requireHousehold();
  if (household.role !== "admin") {
    return { error: "Only household admins can invite people." };
  }

  // The database checks admin rights again (create_invitation), generates the
  // random token and stores only its hash.
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_invitation", { p_household_id: household.id });
  const row = (Array.isArray(data) ? data[0] : data) as { token: string; expires_at: string } | null;

  if (error || !row?.token) {
    return { error: inviteErrorMessage(error?.message) };
  }

  refresh(); // update the pending-invites list
  return { link: `${await getSiteUrl()}/join/${row.token}`, expiresAt: row.expires_at };
}

// Admin cancels a pending invite. RLS only lets admins of the invite's
// household do this; we also scope it to the caller's household.
export async function revokeInvite(formData: FormData) {
  const { household } = await requireHousehold();
  const id = String(formData.get("invitationId") ?? "");
  if (household.role !== "admin" || !/^[0-9a-f-]{36}$/i.test(id)) return;

  const supabase = await createClient();
  await supabase
    .from("invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("household_id", household.id)
    .is("used_at", null);

  refresh();
}

export type AcceptInviteState = { error?: string };

// Signed-in user accepts an invite. The database validates the token
// (exists, not expired, not used, not revoked) and adds the membership in
// one transaction.
export async function acceptInvite(_prev: AcceptInviteState, formData: FormData): Promise<AcceptInviteState> {
  await requireUser();
  const token = String(formData.get("token") ?? "");
  if (!isInviteToken(token)) return { error: inviteErrorMessage("invite_invalid") };

  const supabase = await createClient();

  // MVP rule: one household per person. Allow it if they are already in the
  // invited household (pressing Join twice is harmless).
  const current = await getMyHousehold();
  if (current) {
    const { data } = await supabase.rpc("get_invitation", { p_token: token });
    const status = (Array.isArray(data) ? data[0] : data)?.status;
    if (status !== "already_member") {
      return {
        error: `You're already in "${current.name}". For now each person can belong to one household.`,
      };
    }
  }

  const { error } = await supabase.rpc("accept_invitation", { p_token: token });
  if (error) return { error: inviteErrorMessage(error.message) };

  redirect("/");
}
