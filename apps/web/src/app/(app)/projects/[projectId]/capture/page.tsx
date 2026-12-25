import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { buttonClass, EmptyState, PageHeader } from "@/components/ui";
import { loadStudio } from "@/features/capture/data";
import { CaptureStudio } from "@/features/capture/studio";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Record" };
export default async function Page({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ scene?: string | string[] }> }) {
  const ctx = await getContext();
  const project = await getProject(ctx, (await params).projectId);
  const { scene } = await searchParams;
  const studio = ctx.mode === "live" ? await loadStudio(ctx, project.id) : { status: "no_script" as const };
  if (studio.status === "ready" && !studio.scenes.some((s) => s.sceneKey === scene)) {
    // Put the choice in the address. Choosing again on each refresh would move a founder off the scene they just recorded.
    const first = studio.scenes.find((s) => s.state !== "current" && s.state !== "processing") ?? studio.scenes[0]!;
    redirect(`/projects/${project.id}/capture?scene=${first.sceneKey}`);
  }
  const script = <Link href={`/projects/${project.id}/storyboard`} className={buttonClass()}>Go to outline & script</Link>;
  return (
    <>
      <PageHeader title="Record">{studio.status === "ready" ? studio.status === "ready" && studio.auto.allowed ? "Let Brag record each scene, or record it yourself. Any scene can be done again on its own." : "Record your screen one scene at a time. Any scene can be done again on its own." : project.name}</PageHeader>
      {studio.status === "no_script" && <EmptyState title="No script yet" action={script}>Your script says what to show in each scene. Write and approve it, then record here.</EmptyState>}
      {studio.status === "not_approved" && <EmptyState title="Approve your script first" action={script}>Version {studio.version} isn't approved yet. Recording starts from an approved script, so you only record scenes you'll use. Earlier takes are kept.</EmptyState>}
      {studio.status === "ready" && <CaptureStudio studio={studio} projectId={project.id} selected={String(scene)} />}
    </>
  );
}
