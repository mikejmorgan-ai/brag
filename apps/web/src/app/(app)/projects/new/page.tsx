import type { Metadata } from "next";
import { BriefForm } from "@/components/brief-form";
import { CompanyPrompt } from "@/components/company-prompt";
import { PageHeader } from "@/components/ui";
import { listBrandKits } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "New video" };
export default async function NewVideo() {
  const kits = await listBrandKits(await getContext());
  return <><PageHeader title="New video">Start with your app's address. Brag turns it into an outline and script, then guides you while you record.</PageHeader><CompanyPrompt /><BriefForm project={null} brandKits={kits} /></>;
}
