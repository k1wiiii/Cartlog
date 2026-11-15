// Public Supabase settings. Both values are designed to be public: all data
// access is protected by Row Level Security in the database.
// The service_role key must never be used in this app.
//
// The `process.env.NEXT_PUBLIC_*` references must stay literal so Next.js can
// inline them into the browser bundle.

export function getSupabaseEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and " +
        "NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local (see .env.example), " +
        "then restart the dev server.",
    );
  }

  if (anonKey.startsWith("sb_secret_") || looksLikeServiceRoleJwt(anonKey)) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_ANON_KEY contains a secret/service_role key. " +
        "Use the public anon (or publishable) key instead, and rotate the " +
        "secret key in Supabase if it was ever exposed.",
    );
  }

  return { url, anonKey };
}

// Legacy Supabase keys are JWTs whose payload has a `role` claim.
function looksLikeServiceRoleJwt(key: string): boolean {
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const json = atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(json)?.role === "service_role";
  } catch {
    return false;
  }
}
