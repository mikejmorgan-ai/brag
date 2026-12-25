import type { Metadata } from "next";
import { BriefForm } from "@/components/brief-form";
import { PageHeader } from "@/components/ui";
import { listBrandKits } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "New video" };
export default async function NewVideo({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  const kits = await listBrandKits(await getContext());
  const { brand: wanted } = await searchParams;
  const brand = kits.find((k) => k.id === wanted);
  return <><PageHeader title="New video">Start with your app's address. Brag turns it into an outline and script, then guides you while you record.</PageHeader><BriefForm key={brand?.id ?? "none"} project={null} brandKits={kits} brand={brand} /></>;
}
