import type { ProjectBrief, SceneSpec, Storyboard } from "@brag/contracts";
import { fillIn, tidyScene } from "./checks.ts";

/** A workflow noticed in the app: plain steps, each with the page it happens on. */
export interface SeenWorkflow { name: string; steps: { text: string; url: string }[]; findingIds: string[] }
type Brief = Pick<ProjectBrief, "applicationUrl" | "audience" | "objective" | "primaryWorkflow" | "callToAction">;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const SEES = /^(see|watch|view|get|show|check|review|find|confirm|track)\b/i;
const uncapital = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** "Create an invoice, send it, and see it marked as paid" becomes three parts. */
export function splitWorkflow(text: string): string[] {
  return text.split(/\r?\n|;|\.\s+|→|->|,\s*(?:and\s+)?(?:then\s+)?|\s+(?:and\s+)?then\s+|\s+and\s+(?=(?:see|watch|view|get|send|share|add|create|open|save|export|invite|publish|approve|review|track|check)\b)/i)
    .map((s) => capital(s.replace(/^[\s\d.)*•-]+/, "").replace(/[\s.]+$/, ""))).filter((s) => s.length > 1);
}

/**
 * A first outline written by rules from the founder's own brief. What the brief doesn't say becomes a
 * prompt to fill in, never an invented screen or claim. This is not AI output and is never labeled as such.
 */
export function starterOutline(brief: Brief, newKey: () => string, seen?: SeenWorkflow): Omit<Storyboard, "conceptId"> & { conceptId: null } {
  const app = new URL(brief.applicationUrl), host = app.hostname.replace(/^(www|app)\./, "");
  const viewers = brief.audience.trim() ? uncapital(cut(brief.audience.trim().replace(/[.\s]+$/, ""), 80)) : "your viewers";
  const scene = (s: { title: string; steps: string[]; narration: string; url?: string; labels?: string[]; result?: boolean; evidence?: string[] }): SceneSpec => tidyScene({
    mode: "guided", sceneKey: newKey(), title: cut(s.title, 160), goal: cut(s.title, 160), steps: s.steps.map((x) => cut(x, 200)), narration: s.narration,
    start: { url: s.url ?? app.href, state: "" }, onScreenText: s.labels ?? [], claimsOutcome: s.result ?? false, evidenceIds: (s.evidence ?? []).slice(0, 20),
    preconditions: [], actions: [], completion: [], highlights: [], maskSelectors: [], camera: { treatment: "follow_actions", maxZoom: 1.5 }, estimatedSeconds: 5, recovery: { strategy: "stop", note: "" },
  });
  const why = (part: string) => fillIn(`what you're doing in “${cut(part, 60)}” and why it helps`);

  let start: SceneSpec, middle: SceneSpec[], result: SceneSpec;
  if (seen && seen.steps.length) {
    const [first, ...rest] = seen.steps, last = rest.at(-1);
    start = scene({ title: "Where it starts", steps: [first!.text], url: first!.url, narration: fillIn("what viewers are looking at, in one sentence"), evidence: seen.findingIds });
    const size = Math.max(4, Math.ceil(rest.length / 4)), chunks: SeenWorkflow["steps"][] = [];
    for (let i = 0; i < rest.length; i += size) chunks.push(rest.slice(i, i + size));
    middle = chunks.map((c, i) => scene({ title: chunks.length > 1 ? `${seen.name}, part ${i + 1}` : seen.name, steps: c.map((s) => s.text), url: c[0]!.url, narration: why(seen.name), evidence: seen.findingIds }));
    result = scene({ title: "The result", steps: [fillIn("the screen that shows it worked")], url: last?.url, narration: fillIn("what changed, in the viewer's words"), result: true });
  } else {
    const parts = splitWorkflow(brief.primaryWorkflow);
    const ending = parts.length > 1 && SEES.test(parts.at(-1)!) ? parts.pop()! : null;
    // More than four parts are grouped, so nothing the founder wrote is lost.
    const groups: string[][] = Array.from({ length: Math.min(4, Math.max(2, parts.length)) }, () => []);
    parts.forEach((p, i) => groups[Math.min(groups.length - 1, Math.floor((i * groups.length) / Math.max(parts.length, groups.length)))]!.push(p));
    start = scene({ title: "Where it starts", steps: [fillIn("the screen where this begins, such as your dashboard")], narration: fillIn("what viewers are looking at, in one sentence") });
    middle = groups.map((g, i) => g.length
      ? scene({ title: g[0]!, steps: g, narration: why(g[0]!) })
      : scene({ title: i === 0 ? "The first step" : "The next step", steps: [fillIn(i === 0 ? "the first thing you click or type" : "what you do next")], narration: fillIn("what you're doing and why it helps") }));
    result = scene({ title: "The result", steps: [ending ?? fillIn("the screen that shows it worked")], narration: fillIn("what changed, in the viewer's words"), result: true });
  }
  const cta = cut(brief.callToAction.trim().replace(/[.!\s]+$/, ""), 80);
  return {
    title: cut(brief.primaryWorkflow.trim().split("\n")[0] || seen?.name || `A look at ${host}`, 160), conceptId: null,
    scenes: [
      scene({ title: "The problem", steps: [`Open ${host} and hold on the first screen`], narration: fillIn(`the problem ${viewers} have without your app, in one or two sentences`) }),
      start, ...middle, result,
      scene({ title: "What to do next", steps: ["Go back to your main screen and hold still"], narration: cta ? `${cta} at ${host}.` : fillIn("the one thing viewers should do next"), labels: cta ? [cta] : [] }),
    ],
  };
}
