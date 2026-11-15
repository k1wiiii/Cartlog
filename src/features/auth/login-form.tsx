"use client";

import { useActionState, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Alert, Button, Field } from "@/components/ui";
import { signIn, signUp, type AuthFormState } from "./actions";

const LINK_ERRORS: Record<string, string> = {
  link: "That sign-in link is invalid or has expired. Please sign in, or sign up again to get a new link.",
};

export function LoginForm() {
  const params = useSearchParams();
  const next = params.get("next") ?? "";
  const linkError = LINK_ERRORS[params.get("error") ?? ""];

  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [signInState, signInAction, signingIn] = useActionState<AuthFormState, FormData>(signIn, {});
  const [signUpState, signUpAction, signingUp] = useActionState<AuthFormState, FormData>(signUp, {});

  const state = mode === "signin" ? signInState : signUpState;
  const pending = signingIn || signingUp;

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Sign in or create an account" className="grid grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1">
        {(["signin", "signup"] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`min-h-11 rounded-lg text-base font-semibold transition-colors ${
              mode === m ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900"
            }`}
          >
            {m === "signin" ? "Sign in" : "Create account"}
          </button>
        ))}
      </div>

      {linkError && !state.error && !state.message ? <Alert tone="error">{linkError}</Alert> : null}
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      {state.message ? <Alert tone="success">{state.message}</Alert> : null}

      {mode === "signin" ? (
        <form action={signInAction} className="space-y-4" key="signin">
          <input type="hidden" name="next" value={next} />
          <Field label="Email" name="email" type="email" autoComplete="email" inputMode="email" required defaultValue={signInState.fields?.email} />
          <Field label="Password" name="password" type="password" autoComplete="current-password" required />
          <Button type="submit" disabled={pending} className="w-full">
            {signingIn ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      ) : (
        <form action={signUpAction} className="space-y-4" key="signup">
          <input type="hidden" name="next" value={next} />
          <Field label="Your name" name="displayName" autoComplete="name" required maxLength={80} defaultValue={signUpState.fields?.displayName} />
          <Field label="Email" name="email" type="email" autoComplete="email" inputMode="email" required defaultValue={signUpState.fields?.email} />
          <Field label="Password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} hint="At least 8 characters." />
          <Button type="submit" disabled={pending} className="w-full">
            {signingUp ? "Creating account…" : "Create account"}
          </Button>
        </form>
      )}
    </div>
  );
}
