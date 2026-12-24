"use client";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { writeFromIdea } from "./actions";
import type { IdeaView } from "./data";
import { things } from "./format";

export function Ideas({ projectId, parentId, ideas }: { projectId: string; parentId: string | null; ideas: IdeaView[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  return (
    <div>
      <ul className="grid gap-4 lg:grid-cols-3">{ideas.map(({ id, idea }) => (
        <li key={id} className="panel flex flex-col p-6">
          <h3 className="text-lg font-semibold">{idea.title}</h3>
          <p className="mt-3 border-l-2 border-accent pl-3 text-[1.0625rem]">{idea.hook}</p>
          <dl className="mt-4 space-y-3 text-[0.9375rem]">
            <div><dt className="text-sm text-muted">Shows</dt><dd>{idea.primaryWorkflow}</dd></div>
            <div><dt className="text-sm text-muted">Ends with</dt><dd>{idea.payoff}</dd></div>
            <div><dt className="text-sm text-muted">For</dt><dd>{idea.viewer}</dd></div>
          </dl>
          <details className="mt-3"><summary className="text-sm font-medium text-muted hover:text-text">More about this idea</summary>
            <dl className="mt-2 space-y-3 text-[0.9375rem]">
              <div><dt className="text-sm text-muted">Problem</dt><dd>{idea.problem}</dd></div><div><dt className="text-sm text-muted">Promise</dt><dd>{idea.promise}</dd></div>
              {idea.supporting.length > 0 && <div><dt className="text-sm text-muted">Also shows</dt><dd>{idea.supporting.join(", ")}</dd></div>}
              <div><dt className="text-sm text-muted">Closing line</dt><dd>{idea.cta}</dd></div>
            </dl></details>
          {[...idea.missingEvidence, ...idea.prerequisites.map((p) => `Have ready: ${p}`)].length > 0 && <ul className="mt-4 space-y-1 text-sm text-warn">{[...idea.missingEvidence, ...idea.prerequisites.map((p) => `Have ready: ${p}`)].slice(0, 4).map((m) => <li key={m}>{m}</li>)}</ul>}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
            <Button disabled={pending} onClick={() => start(async () => {
              const r = await writeFromIdea({ projectId, conceptId: id, parentId, idempotencyKey: key });
              setError(r.ok ? null : r.error); if (r.ok) setKey(crypto.randomUUID());
            })}>Write this script</Button>
            <span className="text-sm text-muted">About {idea.estimatedSeconds} seconds{idea.evidenceIds.length > 0 && `, based on ${things(idea.evidenceIds.length, "thing")} Brag saw`}</span>
          </div>
        </li>))}</ul>
      {error && <p role="alert" className="mt-3 text-bad">{error}</p>}
    </div>
  );
}
