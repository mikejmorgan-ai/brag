import { z } from "zod";

export const uuid = z.uuid();
export const httpsUrl = z.url({ protocol: /^https?$/ }).max(2048);
export const origin = z.string().max(300).refine((v) => {
  try { return new URL(v).origin === v; } catch { return false; }
}, "Must be an origin such as https://app.example.com");

// Project brief ---------------------------------------------------------------

export const BRIEF_LIMITS = { vision: 5000, sourceBrief: 40000 } as const;

export const allowedMutation = z.object({
  /** Exact accessible name of the control the user authorizes, e.g. "Add contact". */
  label: z.string().trim().min(1).max(120),
  origin,
  /** How the app returns to its starting state. Shown to the user before capture. */
  reset: z.string().trim().min(1).max(500),
});
export type AllowedMutation = z.infer<typeof allowedMutation>;

/**
 * Finished-video length the pipeline is verified for. Longer tutorials are a later capability:
 * raise `max` only together with tested render time, memory and file-size limits.
 */
/** What viewers are asked to do next. "" means the founder's own words only, or nothing. */
export const CTA_KINDS = ["", "demo", "register", "free", "paid", "contact"] as const;
export type CtaKind = (typeof CTA_KINDS)[number];

export const DURATION_LIMITS = { min: 20, max: 180, default: 45 } as const;

export const TONES = ["clear", "confident", "friendly", "technical"] as const;
const shortList = z.array(z.string().trim().min(1).max(160)).max(20);

export const projectBrief = z.object({
  applicationUrl: z.union([z.literal(""), httpsUrl]),
  audience: z.string().trim().max(500),
  objective: z.string().trim().max(1000),
  primaryWorkflow: z.string().trim().max(1000),
  featuresEmphasize: shortList,
  featuresExclude: shortList,
  durationSeconds: z.number().int().min(DURATION_LIMITS.min).max(DURATION_LIMITS.max),
  /** Only 16:9 is implemented. Do not add ratios until their framing is built and tested. */
  aspectRatio: z.literal("16:9"),
  tone: z.enum(TONES),
  voiceId: z.string().trim().max(120),
  callToAction: z.string().trim().max(120),
  ctaKind: z.enum(CTA_KINDS).default(""),
  /** Where viewers go to act. Shown on screen; a video file can't be clicked. */
  ctaUrl: z.union([z.literal(""), httpsUrl.max(300)]).default(""),
  authorizedOrigins: z.array(origin).max(10),
  allowedMutations: z.array(allowedMutation).max(20),
  pronunciations: z.array(z.object({ from: z.string().trim().min(1).max(80), to: z.string().trim().min(1).max(120) })).max(50),
  /** What the founder said or typed they want from this video. */
  vision: z.string().trim().max(BRIEF_LIMITS.vision).default(""),
  surpriseMe: z.boolean().default(false),
  /** The answer the founder's own AI wrote to Brag's company prompt, kept word for word. */
  sourceBrief: z.string().trim().max(BRIEF_LIMITS.sourceBrief).default(""),
});
export type ProjectBrief = z.infer<typeof projectBrief>;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex color such as #4C7DFF");
export const brandKit = z.object({
  name: z.string().trim().min(1, "Name the brand").max(80),
  primaryColor: hex, backgroundColor: hex, textColor: hex,
  website: z.string().trim().max(300).default(""),
  openingLine: z.string().trim().max(120),
  closingLine: z.string().trim().max(120),
});
export type BrandKitInput = z.infer<typeof brandKit>;

// Evidence -----------------------------------------------------------------------

export const EVIDENCE_STATUSES = ["observed", "tested", "inferred", "unverified"] as const;
export const evidenceStatus = z.enum(EVIDENCE_STATUSES);
export type EvidenceStatus = z.infer<typeof evidenceStatus>;

export const finding = z.object({
  claim: z.string().min(1).max(500),
  evidenceStatus,
  pageUrl: z.string().nullable(),
  observationRef: z.string().max(300).nullable(),
  confidence: z.enum(["low", "medium", "high"]),
  limitations: z.string().max(1000),
  observedAt: z.iso.datetime({ offset: true }),
}).refine((f) => !["observed", "tested"].includes(f.evidenceStatus) || !!f.observationRef,
  "Observed and tested findings need an observation reference");
export type Finding = z.infer<typeof finding>;

export const pageObservation = z.object({
  headings: z.array(z.string().max(200)).max(60),
  navigation: z.array(z.object({ label: z.string().max(200), href: z.string().max(2048) })).max(100),
  controls: z.array(z.object({
    role: z.string().max(40), name: z.string().max(200),
    disabled: z.boolean(), looksMutating: z.boolean(),
  })).max(200),
  inputs: z.array(z.object({ label: z.string().max(200), type: z.string().max(40), required: z.boolean() })).max(100),
  outputs: z.array(z.string().max(300)).max(60),
  emptyStates: z.array(z.string().max(300)).max(20),
  errors: z.array(z.string().max(300)).max(20),
  prerequisites: z.array(z.string().max(300)).max(20),
});
export type PageObservation = z.infer<typeof pageObservation>;

export const explorationLimits = z.object({
  maxPages: z.number().int().min(1).max(40).default(12),
  maxActions: z.number().int().min(0).max(100).default(30),
  maxSeconds: z.number().int().min(15).max(540).default(180),
});
export type ExplorationLimits = z.infer<typeof explorationLimits>;
