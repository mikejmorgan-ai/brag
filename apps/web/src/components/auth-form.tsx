"use client";
import { sendSignInLink, signIn, signInWithGoogle, signUp } from "@/app/actions";
import { ActionForm } from "./action-form";
import { Button, Field, TextLink, describedBy } from "./ui";

export function AuthForm({ mode, google }: { mode: "in" | "up"; google: boolean }) {
  const hint = mode === "up" ? "At least 10 characters." : undefined;
  return (
    <>
      {google && <form action={signInWithGoogle} className="mb-6 border-b border-line pb-6"><Button type="submit" variant="secondary" className="w-full">Continue with Google</Button></form>}
      <ActionForm action={mode === "in" ? signIn : signUp} submit={mode === "in" ? "Sign in" : "Create account"}>
        {(e) => <div className="space-y-5">
          <Field id="email" label="Email" error={e.email}><input id="email" name="email" type="email" autoComplete="email" required className="field" aria-invalid={!!e.email} aria-describedby={describedBy("email", null, e.email)} /></Field>
          <Field id="password" label="Password" hint={hint} error={e.password}><input id="password" name="password" type="password" autoComplete={mode === "in" ? "current-password" : "new-password"} required className="field" aria-invalid={!!e.password} aria-describedby={describedBy("password", hint, e.password)} /></Field>
        </div>}
      </ActionForm>
      <p className="mt-6"><TextLink href="/login/link">Email me a sign-in link instead</TextLink></p>
    </>
  );
}

export function LinkForm() {
  return (
    <ActionForm action={sendSignInLink} submit="Email me a link">
      {(e) => <Field id="email" label="Email" error={e.email}><input id="email" name="email" type="email" autoComplete="email" required className="field" aria-invalid={!!e.email} aria-describedby={describedBy("email", null, e.email)} /></Field>}
    </ActionForm>
  );
}
