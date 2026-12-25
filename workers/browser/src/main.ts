import { createWorkerDb, serve, type Handlers } from "@brag/jobs";
import { browserUnavailable, createCaptureHandler, createExploreHandler, createRehearseHandler } from "./index.ts";

const handlers: Handlers = { explore: createExploreHandler(), rehearse_scene: createRehearseHandler(), capture_scene: createCaptureHandler() };
await serve({ db: createWorkerDb(), handlers, unavailable: browserUnavailable });
