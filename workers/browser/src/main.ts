import type { BlockedCode, JobKind } from "@brag/contracts";
import { createWorkerDb, serve } from "@brag/jobs";
import { exploreHandler } from "./explore/index.ts";
import { browserReady } from "./ready.ts";

// Rehearsal and automated capture are parked, so this worker doesn't claim them.
await serve({
  db: createWorkerDb(),
  handlers: { explore: exploreHandler },
  unavailable: async (): Promise<Partial<Record<JobKind, BlockedCode>>> => ((await browserReady()) ? {} : { explore: "browser_unavailable" }),
});
