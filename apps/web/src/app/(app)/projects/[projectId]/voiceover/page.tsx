import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { loadProduction } from "@/features/production/data";
import { SampleState } from "@/features/production/review-view";
import { VoiceoverView } from "@/features/production/voiceover-view";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Voiceover" };
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const ctx = await getContext(), project = await getProject(ctx, (await params).projectId);
  return <><PageHeader title="Voiceover">Brag reads your script aloud, one scene at a time. Your own microphone is never recorded.</PageHeader>
    {ctx.mode === "sample" ? <SampleState title="No voice in the sample workspace" /> : <VoiceoverView project={project} p={await loadProduction(ctx, project)} />}</>;
}
