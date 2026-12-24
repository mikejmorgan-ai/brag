import type { Metadata } from "next";
import { ReviewPage } from "@/features/production/review-page";
import { getProject } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Review & Export" };
export default async function Page({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ version?: string | string[] }> }) {
  const ctx = await getContext(), version = Number((await searchParams).version);
  return <ReviewPage ctx={ctx} project={await getProject(ctx, (await params).projectId)} chosen={Number.isInteger(version) ? version : null} />;
}
