import { DURATION_LIMITS, estimateNarrationSeconds, type EvidenceStatus, type SceneAction, type SceneSpec, type Storyboard } from "@brag/contracts";

/*
 * The rules for a script, in one place. The web app uses them while editing and before approval; the AI
 * worker uses them on everything a model writes. Pure: no network, no database, no clock.
 */

// Markers -------------------------------------------------------------------------------
// Kept in the text itself so they survive saving, history and restore. Approval refuses both.

const FILL_IN = /\[Fill in: ([^\]]+)\]/i;
const FILL_IN_ALL = /\[Fill in: [^\]]+\]/gi;
/** Something only the founder knows. The editor shows it as a prompt, not as script text. */
export const fillIn = (what: string): string => `[Fill in: ${what.replace(/[[\]]/g, "")}]`;
export const hasFillIn = (text: string): boolean => FILL_IN.test(text);
/** The prompt, when the whole value is one. */
export function fillInPrompt(text: string): string | null {
  const m = FILL_IN.exec(text);
  return m && m[0] === text.trim() ? m[1]! : null;
}

const CHECK = "[Check] ";
/** A step naming something Brag hasn't seen in the app. The founder confirms or rewrites it. */
export const markUnseen = (step: string): string => (isUnseen(step) ? step : `${CHECK}${step}`.slice(0, 200).trimEnd());
export const isUnseen = (step: string): boolean => /^\[check\]/i.test(step.trim());
export const confirmStep = (step: string): string => step.trim().replace(/^\[check\]\s*/i, "");

// Length ---------------------------------------------------------------------------------

const MAX_SCENE_SECONDS = 90;
export const spokenSeconds = (narration: string): number => estimateNarrationSeconds(narration.replace(FILL_IN_ALL, ""));
/** Long enough to hear the narration and to see each step. An estimate until there is real audio and footage. */
export function sceneSeconds(scene: Pick<SceneSpec, "narration" | "steps">): number {
  const spoken = spokenSeconds(scene.narration);
  return Math.min(MAX_SCENE_SECONDS, Math.max(4, scene.steps.length * 3, spoken ? Math.ceil(spoken + 1) : 0));
}
export const totalSeconds = (scenes: readonly Pick<SceneSpec, "estimatedSeconds">[]): number => Math.round(scenes.reduce((n, s) => n + s.estimatedSeconds, 0));

/** What a guided scene looks like once saved. Automated scenes are left exactly as they are. */
export function tidyScene(scene: SceneSpec): SceneSpec {
  if (scene.mode === "automated") return scene;
  const steps = scene.steps.map((s) => s.trim()).filter(Boolean);
  const tidy: SceneSpec = {
    ...scene, title: scene.title.trim() || "Untitled scene", narration: scene.narration.trim(),
    steps: steps.length ? steps : [fillIn("the first thing you do on screen")],
    onScreenText: scene.onScreenText.map((s) => s.trim()).filter(Boolean),
  };
  return { ...tidy, goal: scene.goal.trim() || tidy.title, estimatedSeconds: sceneSeconds(tidy) };
}

// Checks ---------------------------------------------------------------------------------

export type Problem = {
  /** null when it concerns the whole script. */
  sceneKey: string | null;
  field: "title" | "steps" | "narration" | "onScreenText" | "start" | "evidence" | "actions" | "length";
  index?: number;
  /** Errors stop approval. Suggestions don't. */
  severity: "error" | "suggestion";
  code: "fill_in" | "unseen_step" | "outside_app" | "unknown_evidence" | "untested_claim" | "action_not_allowed" | "too_long" | "too_short" | "off_target"
    | "generic_phrase" | "weak_opening" | "left_out_feature" | "other_address" | "no_narration";
  message: string;
};
export interface CheckContext {
  targetSeconds: number;
  /** Origins the founder saved for this app. */
  origins: readonly string[];
  /** Every finding in this project. Anything else a scene points to is refused. */
  evidence: ReadonlyMap<string, EvidenceStatus>;
  leaveOut: readonly string[];
  /** authorizeAction, bound to the user's settings. Without it automated scenes can't pass. */
  authorize?: (action: SceneAction, currentOrigin: string) => { allowed: boolean; message?: string };
}

const GENERIC: [RegExp, string][] = [
  [/\bseamless(ly)?\b/i, "seamless"], [/\beffortless(ly)?\b/i, "effortless"], [/\bgame[- ]chang\w+/i, "game-changing"], [/\brevolutioni[sz]\w*/i, "revolutionize"],
  [/\bcutting[- ]edge\b/i, "cutting-edge"], [/\bnext[- ]level\b/i, "next level"], [/\bsupercharg\w+/i, "supercharge"], [/\bunlock (the|your)\b/i, "unlock"],
  [/\bstreamlin\w+/i, "streamline"], [/\ball[- ]in[- ]one\b/i, "all-in-one"], [/\bbest[- ]in[- ]class\b/i, "best-in-class"], [/\bfast[- ]paced\b/i, "fast-paced"],
  [/\blook no further\b/i, "look no further"], [/\bleverag\w+/i, "leverage"], [/\bempower\w*/i, "empower"], [/\belevate your\b/i, "elevate your"], [/\brobust\b/i, "robust"],
  [/\bpowerful (platform|solution|tool|features?)\b/i, "powerful platform"], [/\btransform the way\b/i, "transform the way"],
];
const WEAK_OPENING = /^(hi|hello|hey|welcome|in this (video|demo|tutorial)|today,? (we|i)|let me (show|introduce)|(we're|we are|i'm|i am) excited)\b/i;
const CLAIM = /\b(successfully|it works|all set|that's it|and (it's |you're )?done|(is|are|was|were|been|it's|they're|you're) (now |already |instantly |automatically )?(sent|saved|paid|published|created|added|updated|completed?|done|delivered|scheduled|approved|connected|imported|booked|signed|live|marked)|marked as|shows up (in|on)|appears (in|on))\b/i;

/** True when the scene says, or its author says, that something worked. */
export const claimsResult = (s: Pick<SceneSpec, "claimsOutcome" | "narration">): boolean => s.claimsOutcome || CLAIM.test(s.narration.replace(FILL_IN_ALL, ""));
/** Guided scenes whose result the founder must promise to show. Brag can't check this from the file. */
export const scenesToConfirm = (scenes: readonly SceneSpec[]): SceneSpec[] => scenes.filter((s) => s.mode === "guided" && claimsResult(s));

const originOf = (u: string) => { try { return new URL(u).origin; } catch { return null; } };
const mentions = (text: string, feature: string) => {
  const f = feature.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return f !== "" && new RegExp(`(^|[^\\p{L}\\p{N}])${f}($|[^\\p{L}\\p{N}])`, "iu").test(text);
};
const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s"“”<>)]+/gi;

export function checkScript(board: Pick<Storyboard, "scenes">, ctx: CheckContext): Problem[] {
  const out: Problem[] = [];
  board.scenes.forEach((s, i) => {
    const add = (p: Omit<Problem, "sceneKey" | "severity">, severity: Problem["severity"] = "error") => out.push({ sceneKey: s.sceneKey, severity, ...p });
    const texts: { field: "title" | "steps" | "narration" | "onScreenText"; index?: number; text: string }[] = [
      { field: "title", text: s.title }, ...s.steps.map((text, index) => ({ field: "steps" as const, index, text })),
      { field: "narration", text: s.narration }, ...s.onScreenText.map((text, index) => ({ field: "onScreenText" as const, index, text })),
    ];
    for (const { field, index, text } of texts) {
      const at = { field, index };
      if (hasFillIn(text)) { add({ ...at, code: "fill_in", message: `Fill this in: ${FILL_IN.exec(text)![1]}.` }); continue; }
      if (field === "steps" && isUnseen(text)) add({ ...at, code: "unseen_step", message: "Brag hasn't seen this in your app. Confirm the step or rewrite it." });
      const generic = GENERIC.find(([re]) => re.test(text));
      if (generic) add({ ...at, code: "generic_phrase", message: `“${generic[1]}” could describe any product. Say what yours does.` }, "suggestion");
      const left = ctx.leaveOut.find((f) => mentions(text, f));
      if (left) add({ ...at, code: "left_out_feature", message: `You asked to leave out “${left}”, and this mentions it.` }, "suggestion");
      for (const raw of text.match(ADDRESS) ?? []) {
        const o = originOf(raw.startsWith("www.") ? `https://${raw}` : raw);
        if (!o || !ctx.origins.includes(o)) { add({ ...at, code: "other_address", message: "This mentions an address other than your app's. Check that you mean it." }, "suggestion"); break; }
      }
    }
    if (hasFillIn(s.start.state)) add({ field: "start", code: "fill_in", message: "Describe the screen this scene starts on, or clear it." });
    const start = originOf(s.start.url);
    if (!start || !ctx.origins.includes(start)) add({ field: "start", code: "outside_app", message: "This scene starts at an address that isn't your app's. Correct it, or change your app's address." });
    for (const id of s.evidenceIds) if (!ctx.evidence.has(id)) { add({ field: "evidence", code: "unknown_evidence", message: "This scene refers to something Brag has no record of." }); break; }
    if (!s.narration.trim()) add({ field: "narration", code: "no_narration", message: "This scene has no words, so it will be silent." }, "suggestion");
    if (spokenSeconds(s.narration) > MAX_SCENE_SECONDS) add({ field: "narration", code: "too_long", message: `This is more than ${MAX_SCENE_SECONDS} seconds of speech. Split it into two scenes.` });
    if (i === 0 && WEAK_OPENING.test(s.narration.trim())) add({ field: "narration", code: "weak_opening", message: "Open with the problem or the result. Viewers decide in the first few seconds." }, "suggestion");

    if (s.mode === "automated") {
      if (claimsResult(s) && !s.evidenceIds.some((id) => ctx.evidence.get(id) === "tested"))
        add({ field: "evidence", code: "untested_claim", message: "This scene says something worked, but nothing tested shows that it does." });
      let at = start ?? "";
      s.actions.forEach((a, index) => {
        const d = ctx.authorize?.(a, at) ?? { allowed: false, message: "This action can't be checked here." };
        if (!d.allowed) add({ field: "actions", index, code: "action_not_allowed", message: d.message ?? "This action isn't allowed." });
        if (a.kind === "navigate") at = originOf(a.url) ?? "";
      });
    }
  });

  const total = totalSeconds(board.scenes), whole = (p: Pick<Problem, "code" | "message">, severity: Problem["severity"]) => out.push({ sceneKey: null, field: "length", severity, ...p });
  if (total > DURATION_LIMITS.max) whole({ code: "too_long", message: `This runs about ${total} seconds. Videos can be up to ${DURATION_LIMITS.max} seconds, so shorten or remove a scene.` }, "error");
  else if (total < DURATION_LIMITS.min) whole({ code: "too_short", message: `This runs about ${total} seconds. Under ${DURATION_LIMITS.min} seconds is hard to follow.` }, "suggestion");
  else if (Math.abs(total - ctx.targetSeconds) > ctx.targetSeconds * 0.3) whole({ code: "off_target", message: `This runs about ${total} seconds. You asked for about ${ctx.targetSeconds}.` }, "suggestion");
  return out;
}
export const blocksApproval = (problems: readonly Problem[]): boolean => problems.some((p) => p.severity === "error");
