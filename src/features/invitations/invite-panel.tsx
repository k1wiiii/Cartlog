"use client";

import { useActionState, useState } from "react";
import { Alert, Button } from "@/components/ui";
import { createInvite, type CreateInviteState } from "./actions";

// Lets an admin create an invite link, then copy or share it.
// The link is shown only once: the server keeps just a hash of the token.
export function InvitePanel({ householdName }: { householdName: string }) {
  const [state, action, pending] = useActionState<CreateInviteState, FormData>(createInvite, {});
  const [copied, setCopied] = useState(false);

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function share(link: string) {
    try {
      await navigator.share({ title: `Join ${householdName}`, text: `Join our household on Family Groceries`, url: link });
    } catch {
      // Share sheet closed or unsupported: nothing to do.
    }
  }

  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <div className="space-y-4">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}

      {state.link ? (
        <div className="space-y-3 rounded-xl bg-emerald-50 p-4 ring-1 ring-emerald-200">
          <p className="text-base font-semibold text-emerald-900">Invite link ready</p>
          <input
            readOnly
            value={state.link}
            aria-label="Invite link"
            onFocus={(e) => e.currentTarget.select()}
            className="block min-h-12 w-full rounded-xl border border-emerald-300 bg-white px-3 font-mono text-sm text-stone-800"
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => copy(state.link!)}>
              {copied ? "Copied!" : "Copy link"}
            </Button>
            {canShare ? (
              <Button type="button" variant="secondary" onClick={() => share(state.link!)}>
                Share…
              </Button>
            ) : null}
          </div>
          <p className="text-sm text-emerald-900">
            Works once and expires in 7 days. Anyone with this link can join, so send it only to the person you mean
            to invite. Copy it now: for security it won&apos;t be shown again.
          </p>
        </div>
      ) : null}

      <form action={action}>
        <Button type="submit" variant={state.link ? "secondary" : "primary"} disabled={pending} className="w-full sm:w-auto">
          {pending ? "Creating link…" : state.link ? "Create another link" : "Create invite link"}
        </Button>
      </form>
    </div>
  );
}
