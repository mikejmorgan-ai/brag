/** FIXTURE: a real Runner limited to checking recordings, for browser tests and local work. The product's worker is src/main.ts. */
import { createWorkerDb, serve } from "@brag/jobs";
import { processRecordingHandler } from "./index.ts";

if (process.env.NODE_ENV === "production") throw new Error("The fixture worker doesn't run in production.");
await serve({ db: createWorkerDb(), handlers: { process_recording: processRecordingHandler }, pollMs: 300 });
