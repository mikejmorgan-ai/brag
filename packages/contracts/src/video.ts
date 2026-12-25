/**
 * How the video is told: its format, the two people in a conversational demo, the customer story, and which
 * parts to show. No Node APIs: the browser bundle uses this file.
 */
import { z } from "zod";

/** What kind of video this is. Asked when a video is started, and kept apart from how it is told. */
export const VIDEO_TYPES = ["feature", "tour", "usecase"] as const;
export const TYPE_INFO: Record<(typeof VIDEO_TYPES)[number], { label: string; hint: string }> = {
  feature: { label: "One feature", hint: "Shows one thing your app does, from start to result." },
  tour: { label: "Several features", hint: "A short walk through a few things your app does." },
  usecase: { label: "A use case", hint: "Tells the problem as a story first, then shows your app solving it. Custom story graphics aren't available yet." },
};

export const VIDEO_FORMATS = ["narrator", "conversation", "walkthrough"] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];
export const FORMAT_INFO: Record<VideoFormat, { label: string; hint: string }> = {
  narrator: { label: "Single narrator", hint: "One voice explains the problem and shows the solution." },
  conversation: { label: "Conversational demo", hint: "A presenter shows your product to a customer who asks what your viewer would ask. Two voices." },
  walkthrough: { label: "Screen-led walkthrough", hint: "Very little talking. Labels on screen point out each step." },
};

export const SCENE_CHOICES = ["must", "auto", "never"] as const;
export type SceneChoice = (typeof SCENE_CHOICES)[number];
export const CHOICE_LABEL: Record<SceneChoice, string> = { must: "Must include", auto: "Let Brag decide", never: "Do not include" };
export const SCENE_ITEMS = [
  ["problem", "Opening on the problem"],
  ["outcome", "Show the result before the steps"],
  ["overview", "Website overview"],
  ["registration", "Registration"],
  ["login", "Login"],
  ["onboarding", "Onboarding and setup"],
  ["dashboard", "Dashboard"],
  ["integrations", "Integrations"],
  ["reports", "Reports and results"],
  ["pricing", "Pricing or trial"],
  ["cta", "Closing call to action"],
] as const;
export type SceneItem = (typeof SCENE_ITEMS)[number][0];

export const EXPERIENCE = ["beginner", "familiar", "technical"] as const;
export const EXPERIENCE_LABEL: Record<(typeof EXPERIENCE)[number], string> = { beginner: "New to this kind of tool", familiar: "Has bought tools like this", technical: "Technical evaluator" };

/** The customer story, in the order the video tells it. Every part is optional. */
export const STORY_FIELDS = [
  ["industry", "Industry", "For example, home services"],
  ["problem", "The problem today", "I spend evenings following up with leads."],
  ["consequence", "What it costs the business", "Some leads wait too long and go elsewhere."],
  ["personal", "What it costs the person", "I keep working after I get home."],
  ["alternative", "How they handle it now", "A spreadsheet and sticky notes"],
  ["outcome", "What changes with your product", "Routine follow-up happens automatically."],
  ["business", "What that does for the business", "Fewer chances fall through the cracks."],
  ["human", "Why they care", "I can switch off and be with my family."],
  ["differentiator", "Why yours over what they do now", "No setup project"],
] as const;
export type StoryField = (typeof STORY_FIELDS)[number][0];

const line = (max: number) => z.string().trim().max(max).default("");
const choices = z.object(Object.fromEntries(SCENE_ITEMS.map(([k]) => [k, z.enum(SCENE_CHOICES).default("auto")])) as Record<SceneItem, z.ZodDefault<z.ZodEnum<{ [K in SceneChoice]: K }>>>);
const story = z.object(Object.fromEntries(STORY_FIELDS.map(([k]) => [k, line(300)])) as Record<StoryField, z.ZodDefault<z.ZodString>>);

export const videoPlan = z.object({
  videoType: z.enum(VIDEO_TYPES).default("feature"),
  format: z.enum(VIDEO_FORMATS).default("narrator"),
  presenterName: line(40),
  customerName: line(40),
  customerRole: line(120),
  frustration: line(300),
  experience: z.enum(EXPERIENCE).default("familiar"),
  questions: z.array(z.string().trim().min(1).max(200)).max(8).default([]),
  /** Empty means Brag picks a voice unlike the presenter's. */
  /** A presenter voice chosen for one scene, by scene key. A scene without one uses the video's voice. */
  sceneVoices: z.record(z.string().max(80), z.string().max(120)).default({}),
  customerVoiceId: line(120),
  story: story.prefault({}),
  scenes: choices.prefault({}),
});
export type VideoPlan = z.infer<typeof videoPlan>;
/** A project that never chose anything, or holds something unreadable, gets the defaults. */
export const readVideoPlan = (value: unknown): VideoPlan => videoPlan.safeParse(value ?? {}).data ?? videoPlan.parse({});
export const DEFAULT_NAMES = { presenter: "Nora", customer: "Sam" } as const;

// Voices --------------------------------------------------------------------------------------

/** The narrators the owner picked, offered first. The first is the default. */
export const FEATURED_VOICES = [
  { id: "6F5Zhi321D3Oq7v1oNT4", name: "Hank, deep and engaging narrator" },
  { id: "UgBBYS2sOqTuMpoF3BR0", name: "Mark" },
  { id: "kdmDKE6EkgrWrrykO9Qt", name: "Alexandra" },
] as const;
export function customerVoice(chosen: string, presenterVoiceId: string): string {
  if (chosen && chosen !== presenterVoiceId) return chosen;
  return presenterVoiceId === FEATURED_VOICES[2].id ? FEATURED_VOICES[1].id : FEATURED_VOICES[2].id;
}

// Dialogue ------------------------------------------------------------------------------------

/**
 * A conversation is written in the narration itself, so it is edited, versioned and hashed like any script:
 * a line starting "Customer:" is the customer, "Presenter:" or no label is the presenter.
 */
export type Speaker = "presenter" | "customer";
export interface Turn { speaker: Speaker; text: string }
const LABEL = /^[ \t]*(presenter|customer)[ \t]*:[ \t]*/i;
export function turns(narration: string): Turn[] {
  const out: Turn[] = [];
  for (const row of narration.split(/\r?\n/)) {
    const label = LABEL.exec(row), text = row.replace(LABEL, "").trim();
    // A line with no label is the presenter's.
    const speaker = (label?.[1]!.toLowerCase() ?? "presenter") as Speaker;
    if (!text) continue;
    const last = out.at(-1);
    if (last && last.speaker === speaker) last.text += ` ${text}`; else out.push({ speaker, text });
  }
  return out;
}
export const isDialogue = (narration: string) => turns(narration).some((t) => t.speaker === "customer");
/** The words that are actually said, without the labels. */
export const spokenWords = (narration: string) => turns(narration).map((t) => t.text).join(" ");
export const DISCLOSURE = "AI-generated demonstration with a simulated customer";

/** What a single voice reads: a script with only "Presenter:" labels is spoken without them. */
export const spokenScript = (narration: string) =>
  !isDialogue(narration) && /^\s*presenter\s*:/im.test(narration) ? turns(narration).map((t) => t.text).join(" ") : narration;
