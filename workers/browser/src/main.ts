import { createWorkerDb, serve, type Handlers } from "@brag/jobs";
import { browserUnavailable, createExploreHandler } from "./index.ts";

/** Automated rehearsal and capture are parked (docs/product.md), so only `explore` is registered. */
const handlers: Handlers = { explore: createExploreHandler() };
await serve({ db: createWorkerDb(), handlers, unavailable: browserUnavailable });
