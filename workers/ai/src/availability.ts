import { BlockedError, type BlockedCode, type JobKind, type LlmProvider } from "@brag/contracts";

const GOOD_FOR = 10 * 60_000, BAD_FOR = 60_000;

/**
 * The Runner's `unavailable` hook. Missing settings are reported at once. The model is confirmed with the
 * provider and the answer is kept for a while, because the hook runs every few seconds. If the provider
 * can't be reached the last known answer stands: that is an outage, not a missing key.
 */
export function availability(create: () => LlmProvider, kinds: readonly JobKind[], now: () => number = Date.now) {
  let code: BlockedCode | null = null, until = 0;
  return async (): Promise<Partial<Record<JobKind, BlockedCode>>> => {
    if (now() >= until) {
      try {
        await create().verify(AbortSignal.timeout(10_000));
        code = null; until = now() + GOOD_FOR;
      } catch (e) {
        if (e instanceof BlockedError) code = e.code;
        else console.log(JSON.stringify({ level: "warn", msg: "model check didn't finish", error: e instanceof Error ? e.name : "unknown" }));
        until = now() + BAD_FOR;
      }
    }
    const blocked = code;
    return blocked ? Object.fromEntries(kinds.map((k) => [k, blocked])) : {};
  };
}
