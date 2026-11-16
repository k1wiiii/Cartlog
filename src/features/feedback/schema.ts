import { z } from "zod";

export const FEEDBACK_MAX = 2000;

// Same limits as the user_feedback table: 1–2000 characters after trimming.
export const feedbackSchema = z.strictObject({
  message: z
    .string()
    .trim()
    .min(1, "Please write a message first.")
    .max(FEEDBACK_MAX, `Please keep it under ${FEEDBACK_MAX} characters.`),
});
