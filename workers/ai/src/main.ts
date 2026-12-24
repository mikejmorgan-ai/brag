import type { BlockedCode, JobKind } from "@brag/contracts";
import { createWorkerDb, serve } from "@brag/jobs";
import { createHandlers, createProvider, providerProblem } from "./index.ts";

const problem = providerProblem();
const unavailable: Partial<Record<JobKind, BlockedCode>> = problem ? { plan_concepts: problem, draft_storyboard: problem, regenerate_scene: problem } : {};
if (!problem) {
  // Checked once and only reported to the operator: a network blip here shouldn't take the worker offline.
  const provider = createProvider();
  const note = (level: string, msg: string, extra: object = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, provider: provider.id, model: provider.model, ...extra }));
  provider.verify(AbortSignal.timeout(30_000)).then(() => note("info", "ai provider ready"), (e: unknown) => note("warn", "ai provider check failed", { reason: e instanceof Error ? e.message : "unknown" }));
}
await serve({ db: createWorkerDb(), handlers: createHandlers(() => createProvider()), unavailable: async () => unavailable });
