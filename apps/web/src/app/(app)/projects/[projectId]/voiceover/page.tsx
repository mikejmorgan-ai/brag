import type { Metadata } from "next";
import { VoiceoverPage } from "@/features/production/voiceover-page";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Voiceover" };
export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const ctx = await getContext();
  return <VoiceoverPage ctx={ctx} project={await getProject(ctx, (await params).projectId)} />;
}
