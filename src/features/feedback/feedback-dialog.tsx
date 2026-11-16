"use client";

import { useId, useState, useTransition } from "react";
import { Alert, Button, Dialog } from "@/components/ui";
import { submitFeedback } from "./actions";
import { FEEDBACK_MAX } from "./schema";

// "Give feedback": a text box and a Send button. After sending it says thanks;
// closing it clears the form for next time.
export function FeedbackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, startTransition] = useTransition();
  const fieldId = useId();

  const close = () => {
    onClose();
    if (sent) {
      setSent(false);
      setMessage("");
    }
    setError(null);
  };

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await submitFeedback({ message });
      if (result.ok) setSent(true);
      else setError(result.error);
    });
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Give feedback"
      description={sent ? undefined : "Something not working, or an idea? Tell us. Only the Cartlog team reads this."}
    >
      {sent ? (
        <div className="space-y-4">
          <Alert tone="success">Thanks! Your feedback was sent.</Alert>
          <Button type="button" className="w-full" onClick={close}>
            Done
          </Button>
        </div>
      ) : (
        <form onSubmit={send} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor={fieldId} className="sr-only">
              Your feedback
            </label>
            <textarea
              id={fieldId}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={5}
              maxLength={FEEDBACK_MAX}
              required
              placeholder="Type your feedback…"
              className="block w-full resize-y rounded-xl px-4 py-3 text-base text-stone-900 ring-1 ring-stone-300 placeholder:text-stone-400 focus:ring-2 focus:ring-emerald-600 focus:outline-none"
            />
            <p className="text-right text-sm text-stone-500">
              {message.length} / {FEEDBACK_MAX}
            </p>
          </div>
          {error && <Alert tone="error">{error}</Alert>}
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || message.trim().length === 0}>
              {pending ? "Sending…" : "Send"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
