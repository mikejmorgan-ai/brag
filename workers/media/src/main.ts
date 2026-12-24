import { createWorkerDb, serve } from "@brag/jobs";
import { mediaWorker } from "./index.ts";
import { processRecordingHandler, removeAbandonedUploads } from "./ingest/index.ts";

const db = createWorkerDb();
const { handlers, unavailable } = mediaWorker();
handlers.process_recording = processRecordingHandler;

// Uploads nobody finished are private screen recordings: remove them after a day. Safe to run from several workers.
const sweep = () => { removeAbandonedUploads(db).catch((e) => console.log(JSON.stringify({ level: "warn", msg: "upload cleanup failed", error: String(e) }))); };
sweep();
setInterval(sweep, 60 * 60 * 1000).unref();

await serve({ db, handlers, unavailable });
