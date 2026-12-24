import Link from "next/link";
import { signOut } from "@/app/actions";
import { Logo } from "@/components/logo";
import { MainNav } from "@/components/nav";
import { getContext } from "@/lib/session";
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const reviewer = ctx.mode === "live" && !!(await ctx.db.rpc("am_reviewer")).data;
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[15.5rem_1fr]">
      <aside className="border-b border-line bg-panel px-4 py-5 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <Link href="/projects" className="mb-6 inline-block px-3"><Logo /></Link>
        <MainNav reviewer={reviewer} />
        <div className="mt-6 px-3 text-sm text-muted lg:mt-auto lg:pt-6">
          {ctx.mode === "live" ? <><p className="truncate" title={ctx.email}>{ctx.email}</p><form action={signOut}><button className="mt-1 min-h-8 underline underline-offset-4 hover:text-text">Sign out</button></form></> : <p>Not signed in</p>}
        </div>
      </aside>
      <div>
        {ctx.mode === "sample" && <p role="status" className="border-b border-warn/40 bg-warn/10 px-6 py-2.5 text-warn"><strong>Sample workspace.</strong> Made-up planning content for reviewing the interface. No AI, recording, voice or rendering service is connected, and nothing can be saved.</p>}
        <main id="main" className="mx-auto max-w-6xl px-6 py-10 lg:px-10">{children}</main>
      </div>
    </div>
  );
}
