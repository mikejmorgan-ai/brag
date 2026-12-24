import { WORKER_KINDS } from "@brag/contracts";
import { createWorkerDb, serve } from "@brag/jobs";
import { availability } from "./availability.ts";
import { createHandlers } from "./handlers/index.ts";
import { providerFromEnv } from "./providers/index.ts";

await serve({ db: createWorkerDb(), handlers: createHandlers(() => providerFromEnv()), unavailable: availability(() => providerFromEnv(), WORKER_KINDS.ai) });
