"use client";

import { useId, useState, useTransition } from "react";
import { Alert, Button, Dialog } from "@/components/ui";
import { joinHouseholdWithCode } from "./active-household";

// "Join another household": paste the invite code (or the whole invite link)
// an admin of that household sent you. On success the app switches to it.
export function JoinHouseholdDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fieldId = useId();
  const hintId = useId();

  const close = () => {
    onClose();
    setCode("");
    setError(null);
  };

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await joinHouseholdWithCode({ code });
      if (result.ok) close();
      else setError(result.error);
    });
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Join another household"
      description="Ask an admin of that household for an invite (Manage household → Invite). Paste the code or the whole link here. You'll stay in your other households."
    >
      <form onSubmit={join} className="space-y-4">
        <div className="space-y-1">
          <label htmlFor={fieldId} className="text-base font-medium text-stone-800">
            Invite code or link
          </label>
          <input
            id={fieldId}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            aria-describedby={hintId}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={500}
            required
            placeholder="https://…/join/… or the code"
            className="block min-h-12 w-full rounded-xl px-4 text-base text-stone-900 ring-1 ring-stone-300 placeholder:text-stone-400 focus:ring-2 focus:ring-emerald-600 focus:outline-none"
          />
          <p id={hintId} className="text-sm text-stone-500">
            Each invite works once and expires after 7 days.
          </p>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid grid-cols-2 gap-3">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || code.trim().length === 0}>
            {pending ? "Joining…" : "Join"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
