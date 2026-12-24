import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";
import { Notice, TextLink } from "@/components/ui";
import { googleAuthEnabled } from "@/lib/config";
export const metadata: Metadata = { title: "Sign in" };
export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <>
      <h1 className="mb-6 text-3xl font-bold">Sign in</h1>
      {error && <div className="mb-6"><Notice tone="error" title={error === "google" ? "Google sign-in isn't available right now." : "That link has expired or was already used."}>Sign in below instead.</Notice></div>}
      <AuthForm mode="in" google={googleAuthEnabled} />
      <p className="mt-8 text-muted">New to Brag? <TextLink href="/signup">Create an account</TextLink></p>
    </>
  );
}
