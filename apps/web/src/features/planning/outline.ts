import { estimateNarrationSeconds, sceneSpec, storyboard, type ProjectBrief, type SceneSpec, type Storyboard } from "@brag/contracts";
import { ctaWording } from "@brag/contracts/rules";

/** Time to speak the line plus a beat to see the result. Real timing comes from the recorded voice. */
export const sceneSeconds = (narration: string) => Math.min(90, Math.max(3, Math.round((estimateNarrationSeconds(narration) + 1) * 10) / 10));
export const clock = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;
export const totalSeconds = (scenes: readonly Pick<SceneSpec, "narration">[]) => scenes.reduce((n, s) => n + sceneSeconds(s.narration), 0);

export function newScene(url: string, over: Partial<SceneSpec> = {}): SceneSpec {
  const base = sceneSpec.parse({ sceneKey: crypto.randomUUID(), title: "New scene", goal: "Show one thing", start: { url: url || "https://example.com/" }, steps: ["Step"], estimatedSeconds: 3 });
  return { ...base, title: "", goal: "", steps: [""], start: { url, state: "" }, ...over };
}
/** A copy is its own scene: it gets its own recording and narration. */
export const copyScene = (s: SceneSpec): SceneSpec => ({ ...structuredClone(s), sceneKey: crypto.randomUUID(), title: `${s.title} (copy)`.slice(0, 160) });

/** Uses only the founder's own words. Goals explain what to write, and narration starts empty so nothing made up gets spoken. */
export function starterOutline(name: string, brief: Pick<ProjectBrief, "applicationUrl" | "primaryWorkflow" | "callToAction" | "ctaKind">): Storyboard {
  const url = brief.applicationUrl;
  const steps = brief.primaryWorkflow.split(/[,;\n→]|\.\s|\bthen\b/i).map((x) => x.trim().replace(/^and\s+/i, "").replace(/\.$/, "")).filter(Boolean).slice(0, 12).map((x) => (x[0]!.toUpperCase() + x.slice(1)).slice(0, 200));
  return { title: `${name} walkthrough`.slice(0, 160), conceptId: null, scenes: [
    newScene(url, { title: "The problem", goal: "Say who this is for and what's hard for them today. Aim for one or two sentences.", steps: ["Open the first page and rest there"] }),
    newScene(url, { title: "Where it starts", goal: "Show the page where the task begins and say what viewers are looking at.", steps: ["Go to the page where the task starts"] }),
    newScene(url, { title: "Do the task", goal: "Do the task one step at a time. Say what each step is for.", steps: steps.length ? steps : ["Do the first step"] }),
    newScene(url, { title: "The result", goal: "Rest on the finished result and say what changed for the viewer.", steps: ["Rest on the finished result"], claimsOutcome: true }),
    newScene(url, { title: "What to do next", goal: "Tell viewers the one thing to do next.", steps: ["Return to the first page and rest there"], narration: ctaWording(brief) }),
  ].map((s) => ({ ...s, estimatedSeconds: sceneSeconds(s.narration) })) };
}

/** What gets saved: blank rows removed, times recalculated, and scenes without approved steps in the guided form. */
export function tidy(board: Storyboard): Storyboard {
  const rows = (list: string[]) => list.map((x) => x.trim()).filter(Boolean);
  return { ...board, title: board.title.trim(), scenes: board.scenes.map((s) => ({
    ...s,
    // Steps a person approved for Brag to perform survive a script edit.
    ...(s.mode === "automated" ? {} : { mode: "guided" as const, actions: [], completion: [] }), title: s.title.trim(), goal: s.goal.trim(), narration: s.narration.trim(), steps: rows(s.steps), onScreenText: rows(s.onScreenText),
    start: { ...s.start, url: s.start.url.trim() }, estimatedSeconds: sceneSeconds(s.narration),
  })) };
}

const MESSAGE: Record<string, string> = {
  title: "Give this scene a title of up to 160 characters.", goal: "Say what this scene shows, in up to 500 characters.", start: "Enter a full address, such as https://app.example.com/page.",
  steps: "Keep it to 12 steps of up to 200 characters each.", narration: "Keep narration under 1,500 characters. Split longer scenes in two.", onScreenText: "Use up to three labels of up to 80 characters each.",
};
export type Checked = { ok: true; board: Storyboard } | { ok: false; fields: Record<string, string> };
/** The same check runs in the browser and on the server. Keys look like "scenes.0.narration". */
export function checkOutline(input: Storyboard, origins: readonly string[]): Checked {
  const board = tidy(input), fields: Record<string, string> = {}, parsed = storyboard.safeParse(board);
  for (const i of parsed.error?.issues ?? []) {
    const [area, n, field] = i.path;
    if (area === "scenes" && typeof n === "number" && typeof field === "string") {
      const none = field === "steps" && board.scenes[n]?.steps.length === 0;
      fields[`scenes.${n}.${field}`] ??= none ? "Add at least one step to follow while recording." : MESSAGE[field] ?? "Check this scene.";
    } else fields[area === "title" ? "title" : "form"] ??= area === "title" ? "Give the outline a title of up to 160 characters." : area === "scenes" ? "An outline needs between 1 and 40 scenes." : i.message;
  }
  board.scenes.forEach((s, n) => { const e = startProblem(s.start.url, origins); if (e) fields[`scenes.${n}.start`] ??= e; });
  return parsed.success && !Object.keys(fields).length ? { ok: true, board: parsed.data } : { ok: false, fields };
}
/** Quick check for the form. Server actions and workers apply authorizeAction from @brag/security, which decides. */
export function startProblem(url: string, origins: readonly string[]): string | null {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) return MESSAGE.start!;
  return origins.includes(new URL(url).origin) ? null : outside(origins);
}
export const outside = (origins: readonly string[]) => `Start inside your app: ${origins.join(" or ") || "add its address to the project first"}.`;
