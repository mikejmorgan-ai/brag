import type { LlmProvider, StructuredRequest } from "@brag/contracts";
import type { z } from "zod";
import { parseOutput } from "./shared.ts";

type Answer = (r: { schemaName: string; system: string; input: string }, call: number) => unknown;

/**
 * FIXTURE, for tests only. Returns what the test tells it to, through the same validation as a real
 * provider. Nothing in the worker imports it, no setting selects it, and it refuses to exist in production.
 */
export class FixtureProvider implements LlmProvider {
  readonly id = "fixture";
  readonly model = "fixture";
  readonly requests: { schemaName: string; system: string; input: string }[] = [];
  readonly #answer: Answer;
  constructor(answer: Answer) {
    if (process.env.NODE_ENV === "production") throw new Error("The fixture provider is for tests only.");
    this.#answer = answer;
  }
  async verify() { /* Always there. */ }
  async generate<T extends z.ZodType>({ schema, schemaName, system, input, signal }: StructuredRequest<T>): Promise<z.infer<T>> {
    signal.throwIfAborted();
    const r = { schemaName, system, input };
    this.requests.push(r);
    const a = this.#answer(r, this.requests.length);
    return parseOutput(schema, typeof a === "string" ? a : JSON.stringify(a));
  }
}
