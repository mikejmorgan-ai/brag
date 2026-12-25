import { z } from "zod";
import { explorationLimits, uuid } from "./domain.ts";

export const JOB_STATUSES = ["queued", "running", "awaiting_approval", "blocked", "failed", "canceled", "completed"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

/** Payloads are untrusted input. Workers parse them again before use. */
export const jobPayloads = {
  explore: z.object({ connectionId: uuid, limits: explorationLimits }),
  plan_concepts: z.object({}),
  /** No concept means drafting straight from the brief, plus whatever Brag has read. */
  /** fromProjectId: a video split off from another reuses what was read from the app there. */
  draft_storyboard: z.object({ conceptId: uuid.nullable(), parentVersionId: uuid.nullable(), fromProjectId: uuid.optional() }),
  /** With no sceneKey, the instruction is the founder's feedback on the whole script. */
  regenerate_scene: z.object({ parentVersionId: uuid, sceneKey: uuid.nullable(), instruction: z.string().max(6000).default("") }),
  rehearse_scene: z.object({}),
  capture_scene: z.object({}),
  /** uploadPath is in the private "recordings" bucket, under <workspace>/<project>/. */
  process_recording: z.object({ uploadPath: z.string().min(1).max(500) }),
  synthesize_voice: z.object({ voiceId: z.string().min(1).max(120) }),
  preview_voice: z.object({ voiceId: z.string().min(1).max(120) }),
  render_video: z.object({ silent: z.boolean().default(false), music: z.boolean().default(true) }),
} as const;
export type JobKind = keyof typeof jobPayloads;
export type JobPayload<K extends JobKind> = z.infer<(typeof jobPayloads)[K]>;

export const jobResults = {
  explore: z.object({ pages: z.number().int(), findings: z.number().int(), actions: z.number().int(), stoppedBy: z.enum(["done", "max_pages", "max_actions", "max_seconds"]) }),
  plan_concepts: z.object({ conceptIds: z.array(uuid).min(1).max(3) }),
  draft_storyboard: z.object({ storyboardVersionId: uuid }),
  regenerate_scene: z.object({ storyboardVersionId: uuid }),
  rehearse_scene: z.object({ sceneRunId: uuid }),
  capture_scene: z.object({ sceneRunId: uuid, artifactId: uuid }),
  process_recording: z.object({ sceneRunId: uuid, artifactId: uuid }),
  synthesize_voice: z.object({ segmentId: uuid, artifactId: uuid }),
  preview_voice: z.object({ artifactId: uuid }),
  render_video: z.object({ renderId: uuid, artifactId: uuid }),
} as const;
export type JobResult<K extends JobKind> = z.infer<(typeof jobResults)[K]>;

export const WORKER_KINDS = {
  ai: ["plan_concepts", "draft_storyboard", "regenerate_scene"],
  browser: ["explore", "rehearse_scene", "capture_scene"],
  media: ["process_recording", "synthesize_voice", "preview_voice", "render_video"],
} as const satisfies Record<string, readonly JobKind[]>;

/** Per workspace, per rolling day. enqueue_job enforces the same numbers. */
export const DAILY_LIMITS: Record<JobKind, number> = {
  explore: 5, plan_concepts: 10, draft_storyboard: 10, regenerate_scene: 40, rehearse_scene: 40, capture_scene: 40,
  process_recording: 100, synthesize_voice: 60, preview_voice: 20, render_video: 10,
};

/** Why work cannot proceed. Each code has user-facing copy; add both together. */
export const BLOCKED_REASONS = {
  database_not_configured: "Brag's database isn't connected in this environment.",
  missing_llm_credentials: "No AI planning provider is connected. Add a Claude, Gemini, Grok or DeepSeek key to the AI worker.",
  model_not_configured: "An AI provider key is set, but no model has been chosen for it.",
  missing_tts_credentials: "No voice provider is connected. Add an ElevenLabs key to the media worker.",
  voice_not_selected: "Choose a voice before generating narration.",
  demo_login_required: "This screen asks for a sign-in. Add a demo login for Brag to use, made for this purpose and holding no real customer data.",
  demo_login_failed: "The demo login didn't work. Check the address, username and password.",
  mfa_required: "This sign-in asks for a one-time code. Brag doesn't get around that. Use a demo account without it.",
  captcha_detected: "Your app asked to confirm a person is there. Brag doesn't get around that check.",
  login_unsupported: "Brag can't use this kind of sign-in. It needs a username and password form on your app's own address.",
  authenticated_capture_unavailable: "Brag can't look inside apps that need a login. Describe the workflow yourself; you'll still record your own screen.",
  origin_not_authorized: "The application's origin isn't on this project's authorized list.",
  destination_not_allowed: "That address points to a private or reserved network, so Brag won't open it.",
  dns_failed: "The application's hostname couldn't be resolved.",
  no_evidence: "Assess the application first. Concepts are only built from what was actually observed.",
  missing_captures: "Some scenes don't have a current recording.",
  missing_narration: "Some scenes don't have current narration.",
  timing_mismatch: "Narration and footage don't fit together in at least one scene.",
  mutation_not_authorized: "A step would change data in your app and hasn't been authorized.",
  ffmpeg_unavailable: "FFmpeg isn't installed on the media worker.",
  browser_unavailable: "Chromium isn't installed on the browser worker.",
} as const;
export type BlockedCode = keyof typeof BLOCKED_REASONS;

/** Throw to finish a job as blocked: a dependency or decision is missing, retrying won't help. */
export class BlockedError extends Error {
  readonly code: BlockedCode;
  constructor(code: BlockedCode, detail?: string) {
    super(detail ?? BLOCKED_REASONS[code]);
    this.name = "BlockedError";
    this.code = code;
  }
}
/** Throw to fail a job. The message is shown to the user, so never include secrets. */
export class JobError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, message: string, retryable = false) {
    super(message);
    this.name = "JobError";
    this.code = code;
    this.retryable = retryable;
  }
}
