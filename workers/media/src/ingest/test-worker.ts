/** FIXTURE runner for tests and development: only recording checks, with the real handler. The product runs workers/media/src/main.ts. */
import { createWorkerDb, serve } from "@brag/jobs";
import { processRecordingHandler, recordingUnavailable } from "./index.ts";

if (process.env.NODE_ENV === "production") throw new Error("test-worker is for tests and development only.");
await serve({
  db: createWorkerDb(), handlers: { process_recording: processRecordingHandler }, pollMs: 300,
  unavailable: async () => { const code = await recordingUnavailable(); return code ? { process_recording: code } : {}; },
});
