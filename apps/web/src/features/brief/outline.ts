import type { ProjectBrief, Storyboard } from "@brag/contracts";
import { checkOutline, newScene, sceneSeconds, startProblem } from "@/features/planning/outline";
import type { Imported } from "./parse";

/** The script from the founder's AI as a draft outline, or null if there's none or it doesn't pass the usual checks. */
export function importedOutline(name: string, brief: Pick<ProjectBrief, "applicationUrl" | "authorizedOrigins">, imported: Imported): Storyboard | null {
  if (!imported.scenes.length) return null;
  const scenes = imported.scenes.map((s) => {
    // A start address outside the app is replaced by the app's own, never opened or trusted.
    const url = s.startUrl && !startProblem(s.startUrl, brief.authorizedOrigins) ? s.startUrl : brief.applicationUrl;
    return newScene(url, { title: s.title, goal: s.goal, steps: s.steps, narration: s.narration, onScreenText: s.labels, claimsOutcome: /result/i.test(s.title), estimatedSeconds: sceneSeconds(s.narration) });
  });
  const checked = checkOutline({ title: `${name} walkthrough`.slice(0, 160), conceptId: null, scenes }, brief.authorizedOrigins);
  return checked.ok ? checked.board : null;
}
