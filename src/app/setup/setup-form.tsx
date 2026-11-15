"use client";

import { useActionState } from "react";
import { Alert, Button, Field } from "@/components/ui";
import { createHousehold, type SetupState } from "./actions";

export function SetupForm() {
  const [state, action, pending] = useActionState<SetupState, FormData>(createHousehold, {});

  return (
    <form action={action} className="space-y-4">
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <Field
        label="Household name"
        name="name"
        required
        maxLength={80}
        placeholder="e.g. The Tan Family"
        defaultValue={state.name}
        hint="Everyone you invite will see this name."
      />
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Creating…" : "Create household"}
      </Button>
    </form>
  );
}
