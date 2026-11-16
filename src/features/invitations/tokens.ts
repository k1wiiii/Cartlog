// Invite tokens are 64 lowercase hex characters (see create_invitation()).
export function isInviteToken(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

// People joining from the app paste either the invite code (the token) or
// the whole invite link. Picks the token out of either; null if there isn't
// exactly a 64-hex-character token on its own or after /join/.
const TOKEN_IN_TEXT = /(?:^|\/join\/|\s)([0-9a-f]{64})(?:$|[/?#\s])/i;
export function inviteTokenFrom(text: unknown): string | null {
  if (typeof text !== "string" || text.length > 500) return null;
  return text.trim().match(TOKEN_IN_TEXT)?.[1]?.toLowerCase() ?? null;
}

// Turns database error codes into messages for people.
export function inviteErrorMessage(code: string | undefined) {
  switch (true) {
    case code?.includes("invite_expired"):
      return "This invite link has expired. Ask your household admin for a new one.";
    case code?.includes("invite_used"):
      return "This invite link has already been used. Ask your household admin for a new one.";
    case code?.includes("invite_revoked"):
      return "This invite link was cancelled. Ask your household admin for a new one.";
    case code?.includes("invite_invalid"):
      return "This invite link isn't valid. Check you copied the whole link.";
    case code?.includes("too_many_active_invites"):
      return "You have 20 unused invites. Cancel some before creating more.";
    case code?.includes("already_in_household"):
      return "You're already in a household. Leave it before joining another.";
    case code?.includes("too_many_households"):
      return "You're in 10 households, the most allowed. Leave one before joining another.";
    case code?.includes("not_household_admin"):
      return "Only household admins can invite people.";
    default:
      return "Something went wrong. Please try again.";
  }
}
