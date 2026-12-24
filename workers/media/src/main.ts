import { createWorkerDb, serve } from "@brag/jobs";
import { sweepTemp } from "./render/handler.ts";
import { mediaHandlers, mediaUnavailable } from "./worker.ts";

/**
 * Register a handler only when it is implemented. Unregistered kinds show "No worker online" in the app.
 * process_recording comes from ./ingest/index.ts and is registered when that branch merges.
 */
await sweepTemp();
await serve({ db: createWorkerDb(), handlers: mediaHandlers, unavailable: mediaUnavailable, concurrency: 2 });
