import type { z } from "zod";
import { JobError, type LlmProvider } from "@brag/contracts";
import { founderBlock } from "./material.ts";
import { InvalidOutputError } from "./providers/shared.ts";

export interface Judged<R> { value: R; /** Must be fixed. */ errors: string[]; /** Worth one more try, not a failure. */ notes: string[] }

/** Asks, checks the answer with code, asks once more with the corrections, then stops. */
export async function generateChecked<T extends z.ZodType, R>(provider: LlmProvider, request: { schema: T; schemaName: string; system: string; input: string; signal: AbortSignal },
  judge: (answer: z.infer<T>) => Judged<R>): Promise<{ value: R; notes: string[] }> {
  let usable: { value: R; notes: string[] } | null = null, corrections: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    request.signal.throwIfAborted();
    try {
      const input = attempt === 0 ? request.input : `${request.input}\n\nYour last answer had problems. Answer again in full, with these fixed.\n${founderBlock("corrections", corrections)}`;
      const r = judge(await provider.generate({ ...request, input }));
      if (!r.errors.length) usable = { value: r.value, notes: r.notes };
      if (usable && (!r.notes.length || attempt === 1)) return usable;
      corrections = [...r.errors, ...r.notes].slice(0, 15);
    } catch (e) {
      if (!(e instanceof InvalidOutputError)) { if (usable && !request.signal.aborted) return usable; throw e; }
      corrections = e.problems;
    }
  }
  if (usable) return usable;
  throw new JobError("ai_answer_unusable", "The AI's answer didn't pass Brag's checks twice, so nothing was saved. Try again, or write it yourself.");
}
