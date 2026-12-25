import type { Metadata } from "next";
import { deleteBrandKit } from "@/app/actions";
import Link from "next/link";
import { BrandForm } from "@/components/brand-form";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader, buttonClass } from "@/components/ui";
import { listBrandKits } from "@/lib/projects";
import { homePage, websiteFromEmail } from "@/features/brands/scan";
import { NewBrand } from "@/features/brands/studio";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Brands" };
export default async function Brand() {
  const ctx = await getContext();
  const kits = await listBrandKits(ctx);
  const host = (w: string) => { const h = homePage(w); return h ? new URL(h).hostname.replace(/^www\./, "") : ""; };
  const saved = kits.map((k) => host(k.website)).filter(Boolean);
  const mine = ctx.mode === "live" ? websiteFromEmail(ctx.email) : null;
  const suggestMine = !!mine && !saved.includes(mine);
  const paths = kits.flatMap((k) => (k.logoPath ? [k.logoPath] : []));
  const signed = ctx.mode === "live" && paths.length ? (await ctx.db.storage.from("brand").createSignedUrls(paths, 3600)).data ?? [] : [];
  const logo = new Map(signed.map((s) => [s.path, s.signedUrl]));
  return (
    <>
      <PageHeader title="Brands">One brand for each company you make videos for: its colors, logo and the lines that open and close each video. Changing a brand means re-rendering, never re-recording.</PageHeader>
      <div className="space-y-4">
        {kits.map((k) => <details key={k.id} className="panel px-6 py-5"><summary className="flex items-center gap-3 text-lg font-semibold">
          {k.logoPath && logo.get(k.logoPath)
            // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed URL
            ? <img src={logo.get(k.logoPath)!} alt="" className="size-8 rounded bg-white object-contain p-0.5" />
            : <span aria-hidden className="size-5 rounded" style={{ background: k.primaryColor }} />}
          {k.name}{k.website && <span className="text-sm font-normal text-muted">{host(k.website)}</span>}</summary>
          <div className="mt-6"><Link href={`/projects/new?brand=${k.id}`} className={`${buttonClass("secondary")} mb-6`}>New video for {k.name}</Link>
            <BrandForm kit={k} />
            {ctx.mode === "live" && <div className="mt-6 border-t border-line pt-5"><ConfirmButton label="Delete" title={`Delete ${k.name}?`} action={deleteBrandKit.bind(null, k.id)}>Projects using it will have no brand. Finished videos stay as they are.</ConfirmButton></div>}</div></details>)}
        <NewBrand formKey={`new-${kits.length}`} defaultWebsite={suggestMine ? mine! : ""} autoSuggest={suggestMine} saved={saved} open={kits.length === 0 || suggestMine} />
      </div>
    </>
  );
}
