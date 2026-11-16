"use server";

import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/features/auth/session";
import { feedbackSchema } from "./schema";

export type FeedbackResult = { ok: true } | { ok: false; error: string };

/**
 * Saves a "Give feedback" message. The browser only sends the text: the
 * sender is the verified session (requireUser), and the database fills
 * user_id from auth.uid() itself (only "message" may be written, and RLS
 * checks user_id = auth.uid()). Nothing is read back.
 */
export async function submitFeedback(input: unknown): Promise<FeedbackResult> {
  const parsed = feedbackSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check your message." };
  }

  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.from("user_feedback").insert({ message: parsed.data.message });

  if (error) {
    if (error.message.includes("feedback_rate_limited")) {
      return { ok: false, error: "Thanks — you've sent a lot of feedback today. Please try again tomorrow." };
    }
    console.error("[feedback] insert failed:", error.code, error.message);
    return { ok: false, error: "We couldn't send your feedback. Please try again." };
  }
  return { ok: true };
}
