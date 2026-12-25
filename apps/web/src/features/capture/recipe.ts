import type { Assertion, SceneAction, SceneSpec } from "@brag/contracts";

/** The steps a person types for Brag to perform, one per line. Each maps to one typed, checked action. */
export const RECIPE_HELP = [
  'click button "Add contact"', 'click link "Contacts"', 'fill "Full name" with "Jordan Vale"',
  'choose "Proposal" in "Stage"', "go to https://demo.example.com/reports", 'expect "Contact added"',
];
export type Recipe = { ok: true; actions: SceneAction[]; completion: Assertion[] } | { ok: false; problem: string };

export function parseRecipe(text: string): Recipe {
  const actions: SceneAction[] = [], completion: Assertion[] = [];
  const lines = text.split("\n").map((l) => l.trim().replace(/[“”]/g, '"')).filter(Boolean);
  for (const [i, line] of lines.entries()) {
    let m: RegExpExecArray | null;
    if ((m = /^go to (https?:\/\/\S+)$/i.exec(line))) actions.push({ kind: "navigate", url: m[1]! });
    else if ((m = /^click (button|link|tab) "(.{1,200})"$/i.exec(line)))
      actions.push({ kind: "click", target: { by: "role", role: m[1]!.toLowerCase() as "button" | "link" | "tab", name: m[2]!, exact: true } });
    else if ((m = /^fill "(.{1,200}?)" with "(.{0,1000})"$/i.exec(line))) actions.push({ kind: "fill", target: { by: "label", text: m[1]!, exact: true }, value: m[2]! });
    else if ((m = /^choose "(.{1,200}?)" in "(.{1,200})"$/i.exec(line))) actions.push({ kind: "select", target: { by: "label", text: m[2]!, exact: true }, option: m[1]! });
    else if ((m = /^expect "(.{1,200})"$/i.exec(line))) completion.push({ kind: "assertVisible", target: { by: "text", text: m[1]!, exact: false }, timeoutMs: 10_000 });
    else return { ok: false, problem: `Line ${i + 1} isn't a step Brag understands: ${line.slice(0, 80)}` };
  }
  if (!actions.length) return { ok: false, problem: "Add at least one step for Brag to perform." };
  if (!completion.length) return { ok: false, problem: 'Add an "expect" line, so Brag can tell the steps worked.' };
  if (actions.length > 40 || completion.length > 10) return { ok: false, problem: "Keep it to 40 steps and 10 expected results." };
  return { ok: true, actions, completion };
}

const quoted = (t: { by: string; name?: string; text?: string }) => `"${t.name ?? t.text ?? ""}"`;
export function formatRecipe(spec: Pick<SceneSpec, "mode" | "actions" | "completion">): string {
  if (spec.mode !== "automated") return "";
  return [
    ...spec.actions.map((a) => a.kind === "navigate" ? `go to ${a.url}`
      : a.kind === "click" && a.target.by === "role" ? `click ${a.target.role} ${quoted(a.target)}`
      : a.kind === "fill" ? `fill ${quoted(a.target)} with "${a.value}"`
      : a.kind === "select" ? `choose "${a.option}" in ${quoted(a.target)}` : ""),
    ...spec.completion.map((c) => c.kind === "assertText" ? `expect "${c.text}"` : c.target.by === "text" ? `expect ${quoted(c.target)}` : ""),
  ].filter(Boolean).join("\n");
}
