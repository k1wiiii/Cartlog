"use client";

import { useActionState } from "react";
import { Alert, Button } from "@/components/ui";
import { acceptInvite, type AcceptInviteState } from "./actions";

// Joining is a button press (POST), never a plain page visit, so link
// previews and prefetching can't use up the invite.
export function JoinForm({ token, householdName }: { token: string; householdName: string }) {
  const [state, action, pending] = useActionState<AcceptInviteState, FormData>(acceptInvite, {});

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Joining…" : `Join ${householdName}`}
      </Button>
    </form>
  );
}
