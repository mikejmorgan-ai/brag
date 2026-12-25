import type { Metadata } from "next";
import Link from "next/link";
import { setArchived } from "@/app/actions";
import { Button, EmptyState, PageHeader, buttonClass } from "@/components/ui";
import { listBrandKits, listProjects } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Projects" };
export default async function Projects({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  const ctx = await getContext();
  const all = await listProjects(ctx);
  const kits = await listBrandKits(ctx);
  const { brand: wanted } = await searchParams;
  const brand = kits.find((k) => k.id === wanted);
  // Filters appear once videos span more than one brand.
  const used = kits.filter((k) => all.some((p) => !p.archived && p.brandKitId === k.id));
  const active = all.filter((p) => !p.archived && (!brand || p.brandKitId === brand.id)), archived = all.filter((p) => p.archived);
  const create = <Link href={brand ? `/projects/new?brand=${brand.id}` : "/projects/new"} className={buttonClass()}>New video</Link>;
  const chip = (href: string, label: string, on: boolean) => <Link key={href} href={href} aria-current={on ? "page" : undefined} className={`rounded-md border px-3 py-1.5 text-sm ${on ? "border-line-strong bg-raised font-semibold" : "border-line text-muted hover:text-text"}`}>{label}</Link>;
  return (
    <>
      <PageHeader title="Projects" actions={active.length > 0 && create} />
      {used.length > 1 && <nav aria-label="Brands" className="mb-4 flex flex-wrap gap-2">{chip("/projects", "All brands", !brand)}{used.map((k) => chip(`/projects?brand=${k.id}`, k.name, brand?.id === k.id))}</nav>}
      {active.length === 0 ? <EmptyState title="Make your first walkthrough" action={create}>Enter your app's address and the one thing viewers should understand. You'll get a script to follow, record your own screen, and Brag adds the voice and finishes the video.</EmptyState>
        : <ul className="panel divide-y divide-line">{active.map((p) => (
          <li key={p.id} className="relative flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-5 hover:bg-raised">
            <div className="min-w-0"><Link href={`/projects/${p.id}`} className="text-lg font-semibold after:absolute after:inset-0">{p.name}</Link>
              <p className="truncate text-muted">{p.brief.applicationUrl ? new URL(p.brief.applicationUrl).host : "No application added yet"}</p></div>
            <time className="text-sm text-muted" dateTime={p.updatedAt}>Updated {new Date(p.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</time>
          </li>))}</ul>}
      {archived.length > 0 && <details className="mt-8"><summary className="font-medium text-muted">Archived ({archived.length})</summary>
        <ul className="mt-3 space-y-2">{archived.map((p) => <li key={p.id} className="flex items-center justify-between gap-4"><Link href={`/projects/${p.id}`} className="text-muted underline underline-offset-4">{p.name}</Link><form action={setArchived.bind(null, p.id, false)}><Button type="submit" variant="quiet">Restore</Button></form></li>)}</ul></details>}
    </>
  );
}
