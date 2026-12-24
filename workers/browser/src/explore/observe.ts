import type { Page } from "playwright";
import { pageObservation, type PageObservation } from "@brag/contracts";
import { elementFacts } from "@brag/browser";
import { looksMutating } from "@brag/security";
import { parseAria, type AriaNode } from "./aria.ts";

const cut = (s: string, n: number) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const uniq = <T,>(list: T[]) => [...new Set(list)];

const CONTROLS = new Set(["button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "tab", "menuitem", "option"]);
const EMPTY = /^(no|nothing|you (don't|haven't|have no)|there (are|is) no|0)\b.{0,120}\b(yet|found|here|available|results?|items?|match(es)?)\b/i;
const MAX_OPTIONS = 12, MAX_BUTTON_READS = 80;

export interface RawLink { label: string; href: string }
export interface Snapshot { nodes: AriaNode[]; statuses: string[]; alerts: string[]; texts: string[]; headings: string[]; dialogs: string[] }
export interface PageReading { observation: PageObservation; links: RawLink[]; passwordField: boolean; snapshot: Snapshot }

const textOf = (nodes: AriaNode[], i: number): string => {
  const parts = [nodes[i]!.name || nodes[i]!.text];
  for (let j = i + 1; j < nodes.length && nodes[j]!.depth > nodes[i]!.depth; j++) parts.push(nodes[j]!.text || nodes[j]!.name);
  return cut(parts.filter(Boolean).join(" "), 300);
};

export async function takeSnapshot(page: Page): Promise<Snapshot> {
  const nodes = parseAria(await page.locator("body").ariaSnapshot({ timeout: 10_000 }));
  const all = (role: string) => uniq(nodes.flatMap((n, i) => (n.role === role ? [textOf(nodes, i)] : [])).filter(Boolean));
  const labels = new Set(nodes.filter((n) => CONTROLS.has(n.role)).map((n) => n.name));
  const texts: string[] = [];
  nodes.forEach((n, i) => {
    if (!["text", "paragraph"].includes(n.role) || !n.text || labels.has(n.text)) return;
    if (n.within.some((r) => ["navigation", "status", "alert", "table", "banner", "contentinfo", "button", "link"].includes(r))) return;
    // A label followed by a strong value is one fact: "Contacts: 3".
    const next = nodes[i + 1];
    texts.push(cut(next?.role === "strong" && next.text ? `${n.text}: ${next.text}` : n.text, 300));
  });
  return { nodes, statuses: all("status"), alerts: all("alert"), headings: all("heading"), dialogs: all("dialog"), texts: uniq(texts) };
}

/** Everything visible that a person could check, read with fixed code. Typed values are never read. */
export async function readPage(page: Page, httpStatus: number | null): Promise<PageReading> {
  const snapshot = await takeSnapshot(page);
  const { nodes } = snapshot;

  // Keep this free of named functions: the loader that runs the worker wraps them in a helper that doesn't exist in the page.
  const dom = await page.evaluate(() => {
    const shown = [...document.querySelectorAll("a[href],input,select,textarea,table")]
      .filter((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility !== "hidden");
    return {
      links: shown.filter((e) => e instanceof HTMLAnchorElement).slice(0, 400).map((a) => ({
        label: (a.getAttribute("aria-label") || a.innerText || a.querySelector("img")?.alt || "").trim(), href: a.href })),
      inputs: shown.filter((e) => e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement).slice(0, 200).map((i) => ({
        label: (i.getAttribute("aria-label") || i.labels?.[0]?.innerText || i.getAttribute("placeholder") || "").trim(), type: i.type || i.tagName.toLowerCase(), required: i.required }))
        .filter((i) => !["hidden", "submit", "button", "reset", "image"].includes(i.type)),
      tables: shown.filter((e) => e instanceof HTMLTableElement).slice(0, 10).map((t) => ({ columns: [...t.querySelectorAll("th")].map((h) => h.innerText.trim()).filter(Boolean).slice(0, 12), rows: t.tBodies[0]?.rows.length ?? 0 })),
    };
  });

  // Buttons are read one by one because "does it submit a form?" isn't visible in the name.
  const buttons = page.getByRole("button").filter({ visible: true });
  const submits = new Set<string>();
  for (let i = 0, n = Math.min(await buttons.count(), MAX_BUTTON_READS); i < n; i++) {
    const f = await elementFacts(buttons.nth(i));
    if (f.isSubmit) submits.add(f.accessibleName);
  }
  let options = 0;
  const controls = nodes.filter((n) => {
    if (!CONTROLS.has(n.role)) return false;
    if (n.role === "combobox") options = 0;
    return n.role !== "option" || options++ < MAX_OPTIONS;
  }).map((n) => ({ role: n.role, name: cut(n.name, 200), disabled: n.disabled,
    looksMutating: n.role === "button" || n.role === "menuitem" ? looksMutating(n.name) || submits.has(n.name) : n.role === "link" ? looksMutating(n.name) : false }));

  const passwordField = dom.inputs.some((i) => i.type === "password");
  const required = dom.inputs.filter((i) => i.required && i.label).map((i) => i.label);
  const isEmpty = (t: string) => t.length <= 200 && EMPTY.test(t);
  const observation = pageObservation.parse({
    headings: snapshot.headings.map((h) => cut(h, 200)).slice(0, 60),
    navigation: dom.links.filter((l) => l.label && /^https?:/.test(l.href) && l.href.length <= 2048).map((l) => ({ label: cut(l.label, 200), href: l.href })).slice(0, 100),
    controls: controls.slice(0, 200),
    inputs: dom.inputs.filter((i) => i.label).map((i) => ({ label: cut(i.label, 200), type: cut(i.type, 40), required: i.required })).slice(0, 100),
    outputs: uniq([...dom.tables.filter((t) => t.columns.length).map((t) => cut(`Table with ${t.columns.join(", ")} (${t.rows} ${t.rows === 1 ? "row" : "rows"})`, 300)), ...snapshot.statuses, ...snapshot.texts.filter((t) => !isEmpty(t))]).slice(0, 40),
    emptyStates: snapshot.texts.filter(isEmpty).slice(0, 20),
    errors: [...(httpStatus !== null && httpStatus >= 400 ? [`The server answered with status ${httpStatus}.`] : []), ...snapshot.alerts].slice(0, 20),
    prerequisites: [...(passwordField ? ["Signing in"] : []), ...(required.length ? [cut(`Required fields: ${required.join(", ")}`, 300)] : [])],
  });
  return { observation, links: dom.links, passwordField, snapshot };
}

/** What a click made appear. */
export function newlyShown(before: Snapshot, after: Snapshot): string[] {
  const seen = new Set([...before.statuses, ...before.alerts, ...before.headings, ...before.dialogs, ...before.texts]);
  return uniq([...after.statuses, ...after.alerts, ...after.dialogs, ...after.headings, ...after.texts]).filter((t) => !seen.has(t)).slice(0, 5);
}
