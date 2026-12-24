import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Logo } from "@/components/logo";
import { Blocked } from "@/components/ui";
import { supabaseConfig } from "@/lib/config";
export const metadata: Metadata = { title: "Setup needed" };
export const dynamic = "force-dynamic";
export default function Setup() {
  if (supabaseConfig) redirect("/projects");
  return (
    <main id="main" className="mx-auto max-w-xl px-6 py-20">
      <Logo /><h1 className="mb-6 mt-10 text-3xl font-bold">Brag needs a database</h1>
      <Blocked code="database_not_configured" />
      <p className="mt-6 text-muted">Accounts and projects can't be opened until the Supabase address and publishable key are set for this deployment. The README lists the two variables.</p>
    </main>
  );
}
