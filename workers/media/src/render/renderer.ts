import type { Cue } from "./captions.ts";
import type { Camera } from "./camera.ts";
import type { SceneTiming } from "./timing.ts";

/** Bounds for one render. The job's own time limit applies on top. */
export const LIMITS = { contentMs: 180_000, totalMs: 200_000, footageMs: 10 * 60_000, inputBytes: 500 * 1024 * 1024, outputBytes: 480 * 1024 * 1024 } as const;

export interface Look { name: string; background: string; text: string; accent: string; openingLine: string; closingLine: string; logo: Uint8Array | null }
export interface PlannedScene {
  /** Local files this worker downloaded and checked. Never addresses. */
  footage: string; narration: string | null;
  timing: SceneTiming; camera: Camera; onScreenText: readonly string[];
  /** Relative to the scene. */
  cues: readonly Cue[];
}
export interface RenderPlan {
  title: string; look: Look; callToAction: string; address: string; scenes: readonly PlannedScene[];
  silent: boolean;
  /** Burned into every frame when set. For test voices. */
  stamp: string | null;
}
export interface Rendered {
  file: string; durationMs: number; frames: number;
  /** Where each scene starts in the finished file. */
  sceneStartsMs: number[];
  cues: Cue[]; captionProblems: string[];
  posterMs: number;
}
/** One implementation today. Anything that turns a plan into a finished file can replace it. */
export interface Renderer {
  readonly id: string;
  render(plan: RenderPlan, options: { dir: string; signal: AbortSignal; onStage?: (message: string) => Promise<void> }): Promise<Rendered>;
}
