import { z } from "zod";

export type ActionResult<T = null> = { ok: true; data: T; message?: string } | { ok: false; error: string; fields?: Record<string, string> };
export const ok = <T>(data: T, message?: string): ActionResult<T> => ({ ok: true, data, message });
export const fail = (error: string, fields?: Record<string, string>): ActionResult<never> => ({ ok: false, error, fields });
export const SAMPLE_READ_ONLY = "The sample workspace is read-only. Connect Supabase to save changes.";

export function invalid(error: z.ZodError): ActionResult<never> {
  const fields: Record<string, string> = {};
  for (const i of error.issues) fields[i.path.join(".") || "form"] ??= i.message;
  return fail("Check the highlighted fields.", fields);
}

const MESSAGES: Record<string, string> = {
  forbidden: "You don't have permission to do that in this workspace.",
  storyboard_not_approved: "Approve your script first. Editing it withdraws the earlier approval.",
  scene_not_found: "That scene isn't in the approved script.",
  stale_parent: "Someone saved a newer version of this script. Reload to see it before saving.",
  not_latest_version: "A newer version of this script exists. Approve that one instead.",
  unknown_evidence: "A scene refers to evidence that isn't in this project.",
  daily_limit_reached: "You've reached today's free limit for this step. It resets over the next 24 hours.",
  already_submitted: "This project already has a video in review. Withdraw it first to send a new one.",
  render_not_ready: "That video isn't finished yet.",
  render_not_current: "Your script changed after this video was made. Approve the script and make a new video first.",
  consent_required: "Confirm that we may view this video.",
  too_many_active_jobs: "Too many jobs are already running. Wait for some to finish.",
};
export function dbError(e: { message: string; code?: string }): ActionResult<never> {
  const known = MESSAGES[e.message];
  if (!known) console.error(JSON.stringify({ msg: "database error", code: e.code, error: e.message }));
  return fail(known ?? "That couldn't be saved. Try again.");
}
