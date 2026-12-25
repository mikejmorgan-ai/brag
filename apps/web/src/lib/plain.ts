import { BLOCKED_REASONS, type BlockedCode } from "@brag/contracts";

/** Problems on Brag's side. Founders can't fix these, so they never see the technical reason. The team sees it in Settings. */
const OURS: readonly string[] = ["database_not_configured", "missing_llm_credentials", "model_not_configured", "missing_tts_credentials", "ffmpeg_unavailable", "browser_unavailable"];
export const isOurs = (code: string) => OURS.includes(code);
export const plainReason = (code: string) => isOurs(code) || !(code in BLOCKED_REASONS)
  ? "This part of Brag isn't available right now. There's nothing you need to fix."
  : BLOCKED_REASONS[code as BlockedCode];
