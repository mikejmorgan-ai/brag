import { z } from "zod";
import { DURATION_LIMITS, uuid } from "./domain.ts";
import { spokenWords } from "./video.ts";

/**
 * Semantic locators only: no CSS, XPath or script. A locator that matches more than one
 * element is an error unless `nth` was chosen explicitly by a person.
 */
export const locator = z.discriminatedUnion("by", [
  z.object({ by: z.literal("role"), role: z.enum(["button", "link", "textbox", "combobox", "checkbox", "radio", "tab",
    "menuitem", "option", "heading", "row", "cell", "listitem", "img", "status", "alert", "dialog", "searchbox", "switch", "table", "region"]),
    name: z.string().min(1).max(200), exact: z.boolean().default(true), nth: z.number().int().min(0).max(200).optional() }),
  z.object({ by: z.literal("label"), text: z.string().min(1).max(200), exact: z.boolean().default(true), nth: z.number().int().min(0).max(200).optional() }),
  z.object({ by: z.literal("testId"), id: z.string().min(1).max(200), nth: z.number().int().min(0).max(200).optional() }),
  z.object({ by: z.literal("text"), text: z.string().min(1).max(200), exact: z.boolean().default(true), nth: z.number().int().min(0).max(200).optional() }),
]);
export type Locator = z.infer<typeof locator>;

const timeoutMs = z.number().int().min(100).max(30_000).default(10_000);
export const assertVisible = z.object({ kind: z.literal("assertVisible"), target: locator, timeoutMs });
export const assertText = z.object({ kind: z.literal("assertText"), target: locator, text: z.string().min(1).max(500),
  match: z.enum(["exact", "contains"]).default("contains"), timeoutMs });
export const assertion = z.discriminatedUnion("kind", [assertVisible, assertText]);
export type Assertion = z.infer<typeof assertion>;

export const sceneAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("navigate"), url: z.url({ protocol: /^https?$/ }).max(2048) }),
  z.object({ kind: z.literal("click"), target: locator }),
  z.object({ kind: z.literal("fill"), target: locator, value: z.string().max(1000) }),
  z.object({ kind: z.literal("select"), target: locator, option: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("scroll"), target: locator.optional(), deltaY: z.number().int().min(-5000).max(5000).optional() }),
  z.object({ kind: z.literal("waitFor"), target: locator, state: z.enum(["visible", "hidden"]).default("visible"), timeoutMs }),
  assertVisible, assertText,
  z.object({ kind: z.literal("screenshot"), name: z.string().regex(/^[a-z0-9-]{1,60}$/) }),
]);
export type SceneAction = z.infer<typeof sceneAction>;
export const ACTION_KINDS = ["navigate", "click", "fill", "select", "scroll", "waitFor", "assertVisible", "assertText", "screenshot"] as const;

export const camera = z.object({
  treatment: z.enum(["wide", "zoom_target", "follow_actions"]).default("follow_actions"),
  /** Bounded so product UI stays legible and honest. */
  maxZoom: z.number().min(1).max(2.5).default(1.5),
  target: locator.optional(),
});

export const SCENE_MODES = ["guided", "automated"] as const;
export const sceneSpec = z.object({
  /**
   * guided: the user performs the steps and records their own screen. This is the product's core flow.
   * automated: Brag performs typed actions. Not offered in the app yet.
   */
  mode: z.enum(SCENE_MODES).default("guided"),
  /** Plain instructions shown as cues while recording, one visible action each. */
  steps: z.array(z.string().trim().min(1).max(200)).max(12).default([]),
  sceneKey: uuid,
  title: z.string().trim().min(1).max(160),
  goal: z.string().trim().min(1).max(500),
  start: z.object({ url: z.url({ protocol: /^https?$/ }).max(2048), state: z.string().max(500).default("") }),
  preconditions: z.array(assertion).max(10).default([]),
  /** Automated scenes only. */
  actions: z.array(sceneAction).max(40).default([]),
  /** Automated scenes only: all must pass for the scene to count as successful. */
  completion: z.array(assertion).max(10).default([]),
  narration: z.string().max(1500).default(""),
  onScreenText: z.array(z.string().trim().min(1).max(80)).max(3).default([]),
  highlights: z.array(locator).max(6).default([]),
  /** Elements blurred before recording starts. If one cannot be verified, capture is blocked. */
  maskSelectors: z.array(locator).max(20).default([]),
  camera: camera.default({ treatment: "follow_actions", maxZoom: 1.5 }),
  estimatedSeconds: z.number().min(1).max(90),
  recovery: z.object({
    strategy: z.enum(["stop", "retry_from_start"]).default("stop"),
    note: z.string().max(500).default(""),
  }).default({ strategy: "stop", note: "" }),
  evidenceIds: z.array(uuid).max(20).default([]),
  /**
   * True when narration says the workflow succeeds. Automated scenes need tested evidence. Guided scenes need
   * the user to confirm, when approving, that the recording will show it.
   */
  claimsOutcome: z.boolean().default(false),
}).superRefine((s, c) => {
  if (s.mode === "guided" && s.steps.length === 0) c.addIssue({ code: "custom", path: ["steps"], message: "Add at least one step to follow while recording" });
  if (s.mode === "automated" && s.actions.length === 0) c.addIssue({ code: "custom", path: ["actions"], message: "Add at least one action" });
  if (s.mode === "automated" && s.completion.length === 0) c.addIssue({ code: "custom", path: ["completion"], message: "Add at least one check that proves the scene worked" });
});
export type SceneSpec = z.infer<typeof sceneSpec>;

export const MAX_SCENES = 40;
export const storyboard = z.object({
  title: z.string().trim().min(1).max(160),
  conceptId: uuid.nullable().default(null),
  scenes: z.array(sceneSpec).min(1).max(MAX_SCENES),
}).refine((s) => new Set(s.scenes.map((x) => x.sceneKey)).size === s.scenes.length, "Scene IDs must be unique");
export type Storyboard = z.infer<typeof storyboard>;

export const videoConcept = z.object({
  title: z.string().min(1).max(160),
  viewer: z.string().min(1).max(300),
  problem: z.string().min(1).max(500),
  promise: z.string().min(1).max(500),
  hook: z.string().min(1).max(300),
  primaryWorkflow: z.string().min(1).max(500),
  supporting: z.array(z.string().max(200)).max(6),
  payoff: z.string().min(1).max(300),
  cta: z.string().min(1).max(120),
  estimatedSeconds: z.number().int().min(DURATION_LIMITS.min).max(DURATION_LIMITS.max),
  evidenceIds: z.array(uuid).max(20),
  missingEvidence: z.array(z.string().max(300)).max(10),
  prerequisites: z.array(z.string().max(300)).max(10),
});
export type VideoConcept = z.infer<typeof videoConcept>;

export const WORDS_PER_MINUTE = 165;
/** Estimate only. Real timing comes from the generated audio file. */
export function estimateNarrationSeconds(text: string): number {
  const words = spokenWords(text).split(/\s+/).filter(Boolean).length;
  return Math.round((words / WORDS_PER_MINUTE) * 600) / 10;
}
