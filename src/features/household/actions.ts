"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser, getMyHousehold } from "@/features/auth/session";

export type SetupState = { error?: string; name?: string };

export async function createHousehold(_prev: SetupState, formData: FormData): Promise<SetupState> {
  const name = String(formData.get("name") ?? "").trim();

  // Re-verify on the server; never trust the page that submitted the form.
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (await getMyHousehold()) redirect("/");

  if (name.length < 1 || name.length > 80) {
    return { error: "Household name must be 1 to 80 characters.", name };
  }

  // create_household() runs in the database as one transaction: it inserts the
  // household and adds auth.uid() (taken from the verified session token, not
  // from anything the browser sends) to household_members as 'admin'.
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_household", { p_name: name });

  if (error) {
    if (error.message.includes("already_in_household")) redirect("/"); // older database: one household per person
    if (error.message.includes("too_many_households")) return { error: "You're in 10 households, the most allowed.", name };
    return { error: "We couldn't create your household. Please try again.", name };
  }

  redirect("/");
}
