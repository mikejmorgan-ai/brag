import { createWorkerDb, serve, type Handlers } from "@brag/jobs";

/** Register a handler only when it is implemented. Unregistered kinds show "No worker online" in the app. */
const handlers: Handlers = {};
await serve({ db: createWorkerDb(), handlers });
