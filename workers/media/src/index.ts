import type { BlockedCode, JobKind } from "@brag/contracts";
import type { Handlers } from "@brag/jobs";
import { haveFfmpeg } from "./ffmpeg.ts";
import { canvasRenderer } from "./render/canvas.ts";
import { renderHandler } from "./render/handler.ts";
import { voiceFromEnv } from "./voice/elevenlabs.ts";
import { previewHandler, synthesizeHandler, type Speaker } from "./voice/handler.ts";

/**
 * Voice and render handlers, plus what can't run here and why. `voice` replaces the real provider in tests only and
 * is refused in production.
 */
export function mediaWorker(env: Record<string, string | undefined> = process.env, voice?: Speaker) {
  const production = env.NODE_ENV === "production", found = voiceFromEnv(env);
  const speaker = voice ?? ("provider" in found ? found.provider : null);
  const o = { production };
  // Registered even without a key, so the app says "blocked" with the reason instead of "no worker".
  const none = async (): Promise<never> => { throw new Error("unavailable kinds never reach a handler"); };
  const handlers: Handlers = {
    synthesize_voice: speaker ? synthesizeHandler(speaker, o) : none,
    preview_voice: speaker ? previewHandler(speaker, o) : none,
    render_video: renderHandler(canvasRenderer, o),
  };
  const unavailable = async (): Promise<Partial<Record<JobKind, BlockedCode>>> => {
    const out: Partial<Record<JobKind, BlockedCode>> = {};
    if (!(await haveFfmpeg())) out.process_recording = out.synthesize_voice = out.preview_voice = out.render_video = "ffmpeg_unavailable";
    if (!voice && "missing" in found) out.synthesize_voice = out.preview_voice = found.missing;
    return out;
  };
  return { handlers, unavailable };
}
