import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/ui";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Record" };
// OWNER: capture. Replace this page; keep the route.
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const project = await getProject(await getContext(), (await params).projectId);
  return <><PageHeader title="Record">{project.name}</PageHeader><EmptyState title="Nothing recorded">Approve a storyboard to start rehearsing scenes.</EmptyState></>;
}
