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
  origin_not_authorized: "That address isn't on your allowed list. Add it under Your app.",
  automation_invite_only: "Automatic recording is open to invited accounts while it's new.",
  invalid_login: "Enter the demo account's name and password.",
  forbidden: "You don't have permission to do that in this workspace.",
  storyboard_not_approved: "Approve the current storyboard first. Editing it withdraws the earlier approval.",
  scene_not_found: "That scene isn't in the approved storyboard.",
  stale_parent: "Someone saved a newer version of this storyboard. Reload to see it before saving.",
  not_latest_version: "A newer storyboard version exists. Approve that one instead.",
  unknown_evidence: "A scene refers to evidence that isn't in this project.",
  daily_limit_reached: "You've reached today's free limit for this step. It resets over the next 24 hours.",
  video_limit_reached: "Your free account covers 2 videos, and you've used them.",
  already_submitted: "This project already has a video in review. Withdraw it first to send a new one.",
  render_not_ready: "That video isn't finished yet.",
  consent_required: "Confirm that we may view this video.",
  too_many_active_jobs: "Too many jobs are already running. Wait for some to finish.",
};
export function dbError(e: { message: string; code?: string }): ActionResult<never> {
  const known = MESSAGES[e.message];
  if (!known) console.error(JSON.stringify({ msg: "database error", code: e.code, error: e.message }));
  return fail(known ?? "That couldn't be saved. Try again.");
}
