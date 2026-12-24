import type { Finding, PageObservation } from "@brag/contracts";

export interface PageRecord { url: string; title: string; observation: PageObservation; observedAt: string; tried: { name: string; outputIndex: number }[] }
/** One plain instruction a person can follow, and the page it happens on. */
export interface WorkflowStep { text: string; url: string }
export interface WorkflowCandidate { name: string; steps: WorkflowStep[]; prerequisites: string[]; pageUrl: string }

const list = (items: string[], max = 8) => items.length > max ? `${items.slice(0, max).join(", ")} and ${items.length - max} more` : items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] ?? "";
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const q = (s: string) => `“${cut(s.replace(/(?<!\.)\.$/, ""), 120)}”`;
export const pageName = (p: Pick<PageRecord, "url" | "title" | "observation">) => cut(p.observation.headings[0] || p.title || new URL(p.url).pathname, 80);

/** RFC 6901, for refs we write ourselves. Returns undefined when nothing is there. */
export function resolvePointer(value: unknown, pointer: string): unknown {
  let at: unknown = value;
  for (const part of pointer.split("/").slice(1)) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[part.replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return at;
}

const CONTROL_FINDINGS = 12;
/** Claims say what was visible and nothing more. Page text appears only inside quotation marks. */
export function findingsFor(page: PageRecord, isLanding: boolean): Finding[] {
  const o = page.observation, name = pageName(page), out: Finding[] = [];
  const add = (claim: string, observationRef: string, limitations: string, confidence: Finding["confidence"] = "high") => {
    const present = resolvePointer(o, observationRef);
    if (present === undefined || (Array.isArray(present) && present.length === 0)) return;
    out.push({ claim: cut(claim, 500), evidenceStatus: "observed", pageUrl: page.url, observationRef, confidence, limitations, observedAt: page.observedAt });
  };
  const seen = "Seen on the page, not tried.";
  if (o.headings[0]) add(`There is a page headed ${q(o.headings[0])}.`, "/headings/0", seen);
  if (isLanding) add(`The app links to ${list([...new Set(o.navigation.map((n) => q(n.label)))])}.`, "/navigation", "Read from the first page. Other pages may link elsewhere.");
  if (o.inputs.length) add(`${q(name)} has fields for ${list(o.inputs.map((i) => q(i.label)))}.`, "/inputs", "The fields were read, not filled in.");
  let controls = 0;
  o.controls.forEach((c, i) => {
    if (!["button", "tab", "menuitem"].includes(c.role) || !c.name || controls >= CONTROL_FINDINGS) return;
    if (page.tried.some((t) => t.name === c.name)) return;
    if (o.controls.findIndex((x) => x.role === c.role && x.name === c.name) !== i) return;
    controls++;
    const same = o.controls.filter((x) => x.role === c.role && x.name === c.name).length;
    add(same > 1 ? `${q(name)} has ${same} ${c.role}s named ${q(c.name)}.` : `${q(name)} has a ${c.role} named ${q(c.name)}${c.disabled ? ", currently disabled" : ""}.`, `/controls/${i}`,
      c.looksMutating ? "Seen, not used, because it may change data. Seeing it doesn't show that it works." : same > 1 ? "Seen, not used, because the names are the same. A step should say which one." : `${seen} Seeing it doesn't show that it works.`);
  });
  o.outputs.forEach((text, i) => {
    const tried = page.tried.find((t) => t.outputIndex === i);
    if (tried) add(`After choosing ${q(tried.name)} on ${q(name)}, the page showed ${q(text.replace(/^After “.*?”: /, ""))}.`, `/outputs/${i}`, "Seen once while exploring. That isn't proof that the workflow succeeds.", "medium");
    else if (i < 6 && text.length <= 160) add(`${q(name)} shows ${q(text)}.`, `/outputs/${i}`, "What was on screen at the time. It can change with the app's data.");
  });
  o.emptyStates.forEach((t, i) => add(`${q(name)} shows an empty state: ${q(t)}.`, `/emptyStates/${i}`, "Add sample data before recording if this page should look full."));
  o.errors.forEach((t, i) => add(`${q(name)} shows an error: ${q(t)}.`, `/errors/${i}`, "It may be temporary."));
  return out;
}

const open = (page: PageRecord): WorkflowStep => ({ text: `Open ${q(pageName(page))}`, url: page.url });

/** Guesses from what was seen. Always saved as inferred: none of these has been carried out. */
export function workflowCandidates(pages: PageRecord[]): WorkflowCandidate[] {
  const out: WorkflowCandidate[] = [];
  for (const p of pages) {
    const o = p.observation;
    const submit = o.controls.find((c) => c.role === "button" && c.looksMutating && !c.disabled && c.name);
    if (o.inputs.length && submit && !o.inputs.some((i) => i.type === "password")) out.push({
      name: submit.name, pageUrl: p.url,
      steps: [open(p), ...o.inputs.slice(0, 12).map((i): WorkflowStep => ({ text: `${i.type.startsWith("select") ? "Choose" : "Fill in"} ${q(i.label)}${i.required ? " (required)" : ""}`, url: p.url })),
        { text: `Choose ${q(submit.name)}`, url: p.url }],
      prerequisites: [`${q(submit.name)} may change data in your app. Record with made-up data in a demo account.`],
    });
    for (const t of p.tried) out.push({
      name: `${t.name} (${pageName(p)})`, pageUrl: p.url,
      steps: [open(p), { text: `Choose ${q(t.name)}`, url: p.url }], prerequisites: [],
    });
    const table = o.outputs.find((x) => x.startsWith("Table with "));
    // A record is linked from its list. A link found on other pages too is the app's menu.
    const elsewhere = new Set(pages.filter((x) => x !== p).flatMap((x) => x.observation.navigation.map((n) => n.href)));
    const detail = !table ? undefined : o.navigation.filter((n) => !elsewhere.has(n.href)).map((n) => ({ n, to: pages.find((x) => x !== p && x.url === n.href.split("#")[0]) }))
      .find(({ to, n }) => to?.observation.headings[0] === n.label);
    if (detail?.to) out.push({
      name: `Open a record from ${pageName(p)}`, pageUrl: p.url,
      steps: [open(p), { text: `Choose ${q(detail.n.label)}`, url: p.url },
        { text: `See ${q(pageName(detail.to))}`, url: detail.to.url }],
      prerequisites: ["The record must still exist when the video is recorded."],
    });
  }
  return out.slice(0, 12);
}
