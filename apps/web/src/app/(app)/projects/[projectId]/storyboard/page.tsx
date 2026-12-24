import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/ui";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Outline & Script" };
// OWNER: planning. Replace this page; keep the route.
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const project = await getProject(await getContext(), (await params).projectId);
  return <><PageHeader title="Outline & Script">{project.name}</PageHeader><EmptyState title="No storyboard yet">Assess the application first, then choose a concept.</EmptyState></>;
}
