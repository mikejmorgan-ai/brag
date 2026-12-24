import { createWorkerDb, serve } from "@brag/jobs";
import { mediaWorker } from "./index.ts";

// Recordings are checked by ./ingest. Register it here: handlers.process_recording = processRecordingHandler.
const { handlers, unavailable } = mediaWorker();
await serve({ db: createWorkerDb(), handlers, unavailable });
