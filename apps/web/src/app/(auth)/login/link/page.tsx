import type { Metadata } from "next";
import { LinkForm } from "@/components/auth-form";
import { TextLink } from "@/components/ui";
export const metadata: Metadata = { title: "Email me a sign-in link" };
export default function SignInLink() {
  return <><h1 className="mb-3 text-3xl font-bold">Email me a sign-in link</h1><p className="mb-6 text-muted">No password needed. New here? The link creates your account.</p><LinkForm /><p className="mt-8"><TextLink href="/login">Use a password instead</TextLink></p></>;
}
