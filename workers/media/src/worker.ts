import type { BlockedCode, JobKind } from "@brag/contracts";
import type { Handlers } from "@brag/jobs";
import { processRecordingHandler } from "./ingest/index.ts";
import { hasMediaTools } from "./media/run.ts";
import { renderVideoHandler } from "./render/handler.ts";
import { previewVoiceHandler, synthesizeVoiceHandler } from "./voice/handlers.ts";
import { createTtsProvider, ttsUnavailable } from "./voice/provider.ts";

const provider = () => createTtsProvider();
export const mediaHandlers: Handlers = {
  synthesize_voice: synthesizeVoiceHandler({ provider }),
  preview_voice: previewVoiceHandler({ provider }),
  render_video: renderVideoHandler(),
  process_recording: processRecordingHandler,
};
/** Checked at start-up and on every heartbeat, so Settings shows what is really missing. */
export async function mediaUnavailable(): Promise<Partial<Record<JobKind, BlockedCode>>> {
  const tools = await hasMediaTools();
  // Narration needs FFmpeg too: its length is measured, not guessed.
  const voice = ttsUnavailable() ?? (tools ? null : "ffmpeg_unavailable");
  return { ...(voice ? { synthesize_voice: voice, preview_voice: voice } : {}), ...(tools ? {} : { render_video: "ffmpeg_unavailable", process_recording: "ffmpeg_unavailable" }) };
}
