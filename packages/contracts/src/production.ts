import { z } from "zod";
import { ACTION_KINDS, locator } from "./storyboard.ts";
import { uuid } from "./domain.ts";

export const CAPTURE_VIEWPORT = { width: 1920, height: 1080 } as const;

export const box = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });
export type Box = z.infer<typeof box>;

/** Milliseconds are measured from the first frame of the scene's own recording. */
export const timelineEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("action"), index: z.number().int(), kind: z.enum(ACTION_KINDS),
    startMs: z.number().min(0), endMs: z.number().min(0), box: box.nullable(), point: z.object({ x: z.number(), y: z.number() }).nullable() }),
  z.object({ type: z.literal("assertion"), startMs: z.number().min(0), endMs: z.number().min(0), passed: z.boolean(), box: box.nullable() }),
  z.object({ type: z.literal("highlight"), startMs: z.number().min(0), target: locator, box }),
  z.object({ type: z.literal("scroll"), startMs: z.number().min(0), scrollX: z.number(), scrollY: z.number() }),
  z.object({ type: z.literal("hold"), startMs: z.number().min(0), endMs: z.number().min(0), reason: z.enum(["pre_action", "post_result"]) }),
]);
export type TimelineEvent = z.infer<typeof timelineEvent>;
export const timeline = z.array(timelineEvent).max(2000);

/** Framing the user sets on their own recording. Boxes are fractions of the frame, 0 to 1. */
export const focusRegion = z.object({
  startMs: z.number().int().min(0), endMs: z.number().int().min(0),
  x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0.2).max(1), height: z.number().min(0.2).max(1),
  highlight: z.boolean().default(false),
}).refine((f) => f.endMs > f.startMs && f.x + f.width <= 1.001 && f.y + f.height <= 1.001, "Focus area must fit inside the frame");
export type FocusRegion = z.infer<typeof focusRegion>;
export const sceneFraming = z.object({
  trimStartMs: z.number().int().min(0).default(0), trimEndMs: z.number().int().min(1).nullable().default(null),
  focus: z.array(focusRegion).max(12).default([]),
});
export type SceneFraming = z.infer<typeof sceneFraming>;

export const sceneFailure = z.object({
  code: z.enum(["precondition_failed", "assertion_failed", "locator_not_found", "locator_ambiguous", "action_not_authorized",
    "navigation_blocked", "mask_unverified", "timeout", "recording_invalid", "browser_error"]),
  message: z.string().max(1000),
  actionIndex: z.number().int().nullable(),
});
export type SceneFailure = z.infer<typeof sceneFailure>;

/** Audio offsets reported by the provider or a real aligner. Never evenly spaced guesses. */
export const alignment = z.object({
  words: z.array(z.object({ text: z.string(), startMs: z.number().min(0), endMs: z.number().min(0), speaker: z.literal("customer").optional() })).max(2000),
});
export type Alignment = z.infer<typeof alignment>;

export const renderManifest = z.object({
  storyboardVersionId: uuid,
  scenes: z.array(z.object({
    sceneKey: uuid,
    sceneRunId: uuid,
    videoArtifactId: uuid,
    framing: sceneFraming,
    captureHash: z.string(),
    narrationHash: z.string(),
    /** null when this scene has no narration text or the render was explicitly requested silent. */
    voiceSegmentId: uuid.nullable(),
  })).min(1),
  brandKitId: uuid.nullable(),
  brandRevision: z.number().int().nullable(),
  // What the brand held at that revision, since the saved brand can change later. Older renders lack it.
  brand: z.object({ primaryColor: z.string(), backgroundColor: z.string(), textColor: z.string(), logoPath: z.string().nullable() }).nullable().optional(),
  silent: z.boolean(),
});
export type RenderManifest = z.infer<typeof renderManifest>;

export const renderQa = z.object({
  passed: z.boolean(),
  checks: z.array(z.object({ id: z.string(), passed: z.boolean(), detail: z.string() })),
});
export type RenderQa = z.infer<typeof renderQa>;
