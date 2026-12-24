import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";
import { TextLink } from "@/components/ui";
import { googleAuthEnabled } from "@/lib/config";
export const metadata: Metadata = { title: "Create an account" };
export default function Signup() {
  return <><h1 className="mb-6 text-3xl font-bold">Create an account</h1><AuthForm mode="up" google={googleAuthEnabled} /><p className="mt-8 text-muted">Already have one? <TextLink href="/login">Sign in</TextLink></p></>;
}
