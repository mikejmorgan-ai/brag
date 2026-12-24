import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/ui";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Application Map" };
// OWNER: planning. Replace this page; keep the route.
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const project = await getProject(await getContext(), (await params).projectId);
  return <><PageHeader title="Application Map">{project.name}</PageHeader><EmptyState title="Not assessed yet">Nothing has been observed in this application.</EmptyState></>;
}
