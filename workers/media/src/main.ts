import { createWorkerDb, keepSwept, serve } from "@brag/jobs";
import { sweepTemp } from "./render/handler.ts";
import { mediaHandlers, mediaUnavailable } from "./worker.ts";

/** Register a handler in ./worker.ts only when it is implemented. Unregistered kinds show "No worker online" in the app. */
await sweepTemp();
const db = createWorkerDb();
keepSwept(db);
await serve({ db, handlers: mediaHandlers, unavailable: mediaUnavailable, concurrency: 2 });
