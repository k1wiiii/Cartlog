import "server-only";

import { cookies } from "next/headers";
import { ACTIVE_HOUSEHOLD_COOKIE } from "@/features/auth/session";

// Remember the chosen household on this device. httpOnly (page scripts can't
// read it), Secure in production, SameSite=Lax. It's only a preference:
// getMyHousehold() checks it against the person's memberships on every
// request. Server-only (not a Server Action), so the browser can't call it;
// callers must pass a household the person is a member of.
export async function rememberHousehold(householdId: string) {
  (await cookies()).set(ACTIVE_HOUSEHOLD_COOKIE, householdId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export async function forgetHousehold() {
  (await cookies()).delete(ACTIVE_HOUSEHOLD_COOKIE);
}
