import "server-only";
import type { ProjectView } from "@/lib/projects";
import type { AppContext } from "@/lib/session";
import { loadProduction } from "./data";

/** Which steps have real, current results. Uses the same rules as the voice and review pages, so they can't disagree. */
export async function getStages(ctx: AppContext, project: ProjectView) {
  if (ctx.mode === "sample") return { map: false, storyboard: false, approved: false, captured: false, voiced: false, rendered: false };
  const [pages, { version, scenes, renders }] = await Promise.all([
    ctx.db.from("application_pages").select("id", { count: "exact", head: true }).eq("project_id", project.id),
    loadProduction(ctx, project),
  ]);
  if (pages.error) throw new Error(pages.error.message);
  return {
    map: !!pages.count, storyboard: !!version, approved: !!version?.approved,
    captured: scenes.length > 0 && scenes.every((s) => s.run),
    voiced: scenes.length > 0 && scenes.every((s) => s.narrationState === "none" || s.narrationState === "current"),
    rendered: renders.some((r) => r.changes.length === 0),
  };
}
