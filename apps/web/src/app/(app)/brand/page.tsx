import type { Metadata } from "next";
import { deleteBrandKit } from "@/app/actions";
import { BrandForm } from "@/components/brand-form";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader } from "@/components/ui";
import { listBrandKits } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Brand kit" };
export default async function Brand() {
  const ctx = await getContext();
  const kits = await listBrandKits(ctx);
  return (
    <>
      <PageHeader title="Brand kit">Colors, logo and lines used to open and close your videos. Changing a kit means re-rendering, never re-recording.</PageHeader>
      <div className="space-y-4">
        {kits.map((k) => <details key={k.id} className="panel px-6 py-5"><summary className="flex items-center gap-3 text-lg font-semibold"><span aria-hidden className="size-5 rounded" style={{ background: k.primaryColor }} />{k.name}</summary><div className="mt-6"><BrandForm kit={k} />
          {ctx.mode === "live" && <div className="mt-6 border-t border-line pt-5"><ConfirmButton label="Delete" title={`Delete ${k.name}?`} action={deleteBrandKit.bind(null, k.id)}>Projects using it will have no brand kit. Finished videos stay as they are.</ConfirmButton></div>}</div></details>)}
        <details className="panel px-6 py-5" open={kits.length === 0}><summary className="text-lg font-semibold">New brand kit</summary><div className="mt-6"><BrandForm key={`new-${kits.length}`} kit={null} /></div></details>
      </div>
    </>
  );
}
