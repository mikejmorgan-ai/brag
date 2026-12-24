import type { EvidenceStatus, PageObservation } from "@brag/contracts";
import type { FormSeen } from "./observe.ts";
import { resolvePointer } from "./observe.ts";

export interface FindingDraft { claim: string; evidenceStatus: Extract<EvidenceStatus, "observed" | "inferred">; observationRef: string | null; confidence: "low" | "medium" | "high"; limitations: string }
export interface WorkflowDraft { name: string; steps: string[]; prerequisites: string[]; from: string[] }

const PER_PAGE = 14;
const q = (s: string) => `"${s.length > 110 ? `${s.slice(0, 107)}…` : s}"`;
const list = (items: string[]) => items.slice(0, 6).map(q).join(", ") + (items.length > 6 ? ` and ${items.length - 6} more` : "");
const DESTRUCTIVE = /\b(delete|remove|clear|reset|cancel|archive|revoke|disconnect|deactivate|destroy|wipe)\b/i;
const ACCOUNT = /\b(log ?(in|out)|sign ?(in|out|up)|subscribe|accept|cookies?|close|dismiss|menu|toggle|search|theme)\b/i;
const NOT_TRIED = "Seen on the page. Brag didn't use it, so what it does wasn't checked.";
const MAY_CHANGE = "Seen on the page. Brag didn't use it because it may change data.";

/** Statements about one page. "observed" always points at the stored observation; everything else is marked as a guess. */
export function describePage(path: string, o: PageObservation, forms: FormSeen[]): { findings: FindingDraft[]; workflows: WorkflowDraft[] } {
  const findings: FindingDraft[] = [], workflows: WorkflowDraft[] = [];
  const observed = (claim: string, observationRef: string, limitations = "") => {
    if (resolvePointer(o, observationRef) !== undefined) findings.push({ claim: claim.slice(0, 500), evidenceStatus: "observed", observationRef, confidence: "high", limitations });
  };
  if (o.prerequisites.length) observed(`${path} asks visitors to sign in`, "/prerequisites/0", "Brag doesn't sign in, so nothing behind this page was seen.");
  const main = o.headings[0];
  if (main) observed(`The page at ${path} is headed ${q(main)}`, "/headings/0");
  const fields = o.inputs.map((i) => i.label).filter(Boolean);
  if (fields.length) observed(`${path} has fields for ${list(fields)}`, "/inputs", "Nothing was typed or sent.");
  o.outputs.slice(0, 3).forEach((t, i) => observed(t.startsWith("Table: ") ? `${path} shows a table with the columns ${t.slice(7)}` : `${path} shows ${q(t)}`, `/outputs/${i}`));
  o.emptyStates.slice(0, 2).forEach((t, i) => observed(`${path} has an empty state: ${q(t)}`, `/emptyStates/${i}`));
  o.errors.slice(0, 2).forEach((t, i) => observed(`${path} shows an error: ${q(t)}`, `/errors/${i}`, "This may be temporary."));
  const names = new Set<string>();
  o.controls.forEach((c, i) => {
    if (!c.name || names.has(c.name) || names.size >= 6) return;
    names.add(c.name);
    observed(`${path} has a ${q(c.name)} ${c.role === "tab" ? "tab" : c.role === "switch" ? "switch" : "button"}${c.disabled ? ", turned off" : ""}`, `/controls/${i}`, c.looksMutating ? MAY_CHANGE : NOT_TRIED);
  });

  if (!o.prerequisites.length) {
    const place = main ?? path;
    const guess = (action: string, steps: string[], confidence: "low" | "medium", what: string) => {
      const i = o.controls.findIndex((c) => c.name === action);
      const claim = `People can probably ${what} from ${q(place)}`;
      findings.push({ claim: claim.slice(0, 500), evidenceStatus: "inferred", observationRef: i >= 0 ? `/controls/${i}` : null, confidence, limitations: "A guess from the page's labels. Brag didn't try it." });
      workflows.push({ name: action.slice(0, 120), steps: steps.map((s) => s.slice(0, 200)), prerequisites: [], from: [claim.slice(0, 500), ...(main ? [`The page at ${path} is headed ${q(main)}`] : [])] });
    };
    for (const f of forms) {
      if (!f.submit || !f.fields.length || f.hasPassword || DESTRUCTIVE.test(f.submit) || ACCOUNT.test(f.submit)) continue;
      guess(f.submit, [`Open ${q(place)}`, `Fill in ${list(f.fields)}`, `Choose ${q(f.submit)}`], "medium", `use ${q(f.submit)} after filling in ${list(f.fields)}`);
    }
    const submits = new Set(forms.map((f) => f.submit));
    const single = o.controls.filter((c, _, a) => c.name && !c.disabled && !c.looksMutating && c.role === "button" && !submits.has(c.name) && !ACCOUNT.test(c.name) && a.filter((x) => x.name === c.name).length === 1);
    for (const c of single.slice(0, 1)) guess(c.name, [`Open ${q(place)}`, `Choose ${q(c.name)}`], "low", `use ${q(c.name)}`);
  }
  // Guesses go last on the page but must survive the cap, because workflows point at them.
  const guesses = findings.filter((f) => f.evidenceStatus === "inferred");
  return { findings: [...findings.filter((f) => f.evidenceStatus === "observed").slice(0, PER_PAGE - Math.min(guesses.length, 4)), ...guesses], workflows };
}
