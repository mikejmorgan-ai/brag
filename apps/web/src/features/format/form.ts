import { SCENE_ITEMS, STORY_FIELDS, videoPlan, type VideoPlan } from "@brag/contracts";
import { z } from "zod";

const rows = (s: string, max: number) => s.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => x.slice(0, max));
const leaveOut = z.array(z.string().max(160)).max(20, "Keep it to 20 lines.");

export type ReadForm = { ok: true; plan: VideoPlan; leaveOut: string[] } | { ok: false; fields: Record<string, string> };
/** Turns the format form into what gets saved. */
export function readForm(form: FormData): ReadForm {
  const get = (k: string) => String(form.get(k) ?? "");
  const plan = videoPlan.safeParse({
    videoType: form.get("videoType") ?? undefined, format: get("format") || undefined, presenterName: get("presenterName"), customerName: get("customerName"), customerRole: get("customerRole"),
    frustration: get("frustration"), experience: get("experience") || undefined, questions: rows(get("questions"), 200), customerVoiceId: get("customerVoiceId"),
    story: Object.fromEntries(STORY_FIELDS.map(([k]) => [k, get(`story.${k}`)])),
    scenes: Object.fromEntries(SCENE_ITEMS.map(([k]) => [k, get(`scenes.${k}`) || undefined])),
  });
  const out = leaveOut.safeParse(rows(get("leaveOut"), 160));
  const fields: Record<string, string> = {};
  for (const i of plan.error?.issues ?? []) fields[i.path.join(".")] ??= i.path[0] === "questions" ? "Keep it to 8 questions." : "That's too long. Shorten it.";
  if (!out.success) fields.leaveOut = "Keep it to 20 lines.";
  return plan.success && out.success ? { ok: true, plan: plan.data, leaveOut: out.data } : { ok: false, fields };
}
