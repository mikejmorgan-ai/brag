import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { confirmEmailLink } from "@/app/actions";
import { Button } from "@/components/ui";
export const metadata: Metadata = { title: "Finish signing in", referrer: "no-referrer" };
export default async function Confirm({ searchParams }: { searchParams: Promise<{ token_hash?: string }> }) {
  const { token_hash } = await searchParams;
  if (!token_hash) redirect("/login?error=link");
  return (
    <main className="mx-auto max-w-md px-6 py-24">
      <h1 className="mb-6 text-3xl font-bold">Finish signing in</h1>
      <form action={confirmEmailLink}><input type="hidden" name="token_hash" value={token_hash} /><Button type="submit" className="w-full">Sign in to Brag</Button></form>
    </main>
  );
}
