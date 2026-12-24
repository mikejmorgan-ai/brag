import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/ui";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Voiceover" };
// OWNER: production. Replace this page; keep the route.
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const project = await getProject(await getContext(), (await params).projectId);
  return <><PageHeader title="Voiceover">{project.name}</PageHeader><EmptyState title="No narration yet">Approve a storyboard, then choose a voice.</EmptyState></>;
}
