import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/ui";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Review & Export" };
// OWNER: production. Replace this page; keep the route.
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const project = await getProject(await getContext(), (await params).projectId);
  return <><PageHeader title="Review & Export">{project.name}</PageHeader><EmptyState title="No video yet">Record scenes and generate narration first.</EmptyState></>;
}
