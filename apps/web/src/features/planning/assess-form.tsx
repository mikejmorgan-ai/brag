"use client";
import { ActionForm } from "@/components/action-form";
import { describedBy, Field } from "@/components/ui";
import { startAssessment } from "./actions";

export function AssessForm({ projectId, requestKey, again, dependencyOrigins }: { projectId: string; requestKey: string; again: boolean; dependencyOrigins: string[] }) {
  return (
    <ActionForm action={startAssessment.bind(null, projectId)} submit={again ? "Read again" : "Read my app"}>
      {(e) => <>
        <input type="hidden" name="requestKey" value={requestKey} />
        <details className="mt-5" open={!!e.dependencyOrigins || dependencyOrigins.length > 0}>
          <summary className="font-medium text-muted">My app loads files from other addresses</summary>
          <div className="mt-4 max-w-xl"><Field id="dependencyOrigins" label="Other addresses" hint="One per line, such as https://cdn.example.com. Pages can load files from these, but Brag won't open them." error={e.dependencyOrigins}>
            <textarea id="dependencyOrigins" name="dependencyOrigins" rows={3} className="field" defaultValue={dependencyOrigins.join("\n")} aria-invalid={!!e.dependencyOrigins} aria-describedby={describedBy("dependencyOrigins", true, e.dependencyOrigins)} />
          </Field></div>
        </details>
      </>}
    </ActionForm>
  );
}
