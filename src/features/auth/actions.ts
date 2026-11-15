"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/features/auth/redirects";

export type AuthFormState = {
  error?: string;
  message?: string;
  fields?: { email?: string; displayName?: string };
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readEmail(formData: FormData) {
  return String(formData.get("email") ?? "").trim().toLowerCase();
}

export async function signIn(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = readEmail(formData);
  const password = String(formData.get("password") ?? "");
  const next = safeNextPath(formData.get("next"));

  if (!EMAIL_RE.test(email) || !password) {
    return { error: "Enter your email and password.", fields: { email } };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    if (error.code === "email_not_confirmed") {
      return {
        error: "Please confirm your email first. Check your inbox for the link we sent.",
        fields: { email },
      };
    }
    if (error.code === "over_request_rate_limit") {
      return { error: "Too many attempts. Please wait a minute and try again.", fields: { email } };
    }
    // Same message for unknown email and wrong password (no account enumeration).
    return { error: "That email and password don't match. Please try again.", fields: { email } };
  }

  redirect(next);
}

export async function signUp(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = readEmail(formData);
  const password = String(formData.get("password") ?? "");
  const displayName = String(formData.get("displayName") ?? "").trim();
  const fields = { email, displayName };

  if (!displayName || displayName.length > 80) {
    return { error: "Enter your name (up to 80 characters).", fields };
  }
  if (!EMAIL_RE.test(email)) {
    return { error: "Enter a valid email address.", fields };
  }
  if (password.length < 8 || password.length > 72) {
    return { error: "Password must be 8 to 72 characters.", fields };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { display_name: displayName },
      emailRedirectTo: `${await siteUrl()}/auth/callback?next=/setup`,
    },
  });

  if (error) {
    if (error.code === "weak_password") {
      return { error: "Please choose a stronger password.", fields };
    }
    if (error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit") {
      return { error: "Too many sign-up attempts. Please wait a few minutes and try again.", fields };
    }
    return { error: "We couldn't create your account. Please try again.", fields };
  }

  // Email confirmation turned off in Supabase: the user is signed in already.
  if (data.session) redirect("/setup");

  // Email confirmation on (Supabase default). Supabase also returns this for an
  // email that is already registered, so we show the same message either way.
  return {
    message: `We sent a confirmation link to ${email}. Open it on this device to finish signing up.`,
    fields,
  };
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

async function siteUrl() {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
  if (configured) return configured;
  // Fallback for local development. Supabase only sends users to URLs on its
  // Redirect URLs allow-list, so a spoofed Host header cannot hijack the link.
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}
