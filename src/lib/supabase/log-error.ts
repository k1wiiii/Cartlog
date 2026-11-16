import "server-only";

// Logs a failed Supabase/Postgres call to the SERVER console in full: the
// Postgres error code (e.g. 42501 = permission denied, 23505 = duplicate,
// P0002 = not found), the message, and any details/hint, so a failing write
// can be diagnosed from the logs (Vercel → Logs, or the `next dev` terminal).
// Never send this to the browser: the actions return a plain message instead.
type DbError = { code?: string; message?: string; details?: string | null; hint?: string | null };

export function logSupabaseError(where: string, error: DbError | null | undefined) {
  if (!error) return;
  console.error(`Supabase error ${where}:`, {
    code: error.code ?? null,
    message: error.message ?? null,
    details: error.details ?? null,
    hint: error.hint ?? null,
  });
}
