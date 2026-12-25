import { DURATION_LIMITS, type ProjectBrief } from "@brag/contracts";

/**
 * Reads the answer an AI gives to COMPANY_PROMPT. Pure text matching, so it runs in the browser and on the
 * server and needs no AI provider. Whatever it can't find stays empty for the founder to fill in.
 */
export interface ImportedScene { title: string; goal: string; startUrl: string; steps: string[]; narration: string; labels: string[] }
export interface ImportedBrand { name: string; primaryColor: string; backgroundColor: string; textColor: string; openingLine: string; closingLine: string; logoUrl: string }
export interface Imported {
  name: string; applicationUrl: string; audience: string; primaryWorkflow: string; objective: string;
  featuresEmphasize: string[]; featuresExclude: string[]; callToAction: string;
  durationSeconds: number | null; tone: ProjectBrief["tone"] | null; pronunciations: ProjectBrief["pronunciations"];
  brand: ImportedBrand | null; scenes: ImportedScene[];
  /** Fields the AI marked UNKNOWN or left to the founder. */
  unknown: string[];
}

type Section = "pitch" | "project" | "brand" | "script" | "funding" | "check";
const SECTIONS: [Section, RegExp][] = [
  ["pitch", /^pitch\b/i], ["project", /^project$/i], ["brand", /^brand kit$/i], ["script", /^script( and recording guide)?\b/i],
  ["funding", /^funding review\b/i], ["check", /^check before recording\b/i],
];

/** Drops the markdown an AI tends to add, keeping one plain line per line. */
const clean = (text: string) => text.replace(/\r/g, "").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').split("\n")
  .filter((l) => !/^\s*(```|~~~|---+\s*$|\*\*\*+\s*$)/.test(l))
  .map((l) => l.replace(/^\s*(#{1,6}|>)\s*/, "").replace(/\*\*|__|`/g, "").trim());

function sections(lines: string[]): Record<Section, string[]> {
  const out: Record<Section, string[]> = { pitch: [], project: [], brand: [], script: [], funding: [], check: [] };
  let current: Section | null = null;
  for (const line of lines) {
    const heading = line.replace(/^\d\s*[.)]\s*/, "").replace(/\s*\([^)]*\)\s*:?$/, "").replace(/:$/, "");
    const found = SECTIONS.find(([, re]) => re.test(heading) && (heading === heading.toUpperCase() || /^\d\s*[.)]/.test(line)));
    if (found) current = found[0];
    else if (current) out[current].push(line);
  }
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Splits a section at its labels. A label ends with a colon or stands alone, with an optional note in brackets. */
function fields(lines: string[], labels: string[]): Record<string, string[]> {
  const res = labels.map((l) => [l, new RegExp(`^(?:[-*•]\\s*)?${escape(l).replace(/\\\?$/, "\\??")}\\s*(?:\\([^)]*\\))?\\s*(?::\\s*(.*))?$`, "i")] as const);
  const out: Record<string, string[]> = {};
  let current: string | null = null;
  for (const line of lines) {
    const hit = res.map(([l, re]) => [l, re.exec(line)] as const).find(([, m]) => m);
    if (hit) { current = hit[0]; out[current] = hit[1]![1] ? [hit[1]![1]] : []; }
    else if (current) out[current]!.push(line);
  }
  return out;
}

const unbullet = (l: string) => l.replace(/^(?:[-*•]|\d{1,2}[.)])\s+/, "").trim();
const unquote = (s: string) => s.replace(/^"([\s\S]*)"$/, "$1").trim();
const missing = (s: string) => /^(unknown\b|ask [a-z]+$|none( confirmed yet)?\.?$|n\/a$|\[.*\]$)/i.test(s);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") : s);
const firstUrl = (s: string) => /https?:\/\/[^\s"<>()\]]+/i.exec(s)?.[0]?.replace(/[.,;:]+$/, "") ?? "";

const PROJECT = ["Project name", "Your app's web address", "Who is it for?", "What should the video show?", "What should viewers understand or do?",
  "Features to emphasize", "Features or pages to leave out", "Call to action", "Target length", "Tone", "Pronunciation"];
const BRAND = ["Brand kit name", "Colors", "Accent", "Accent color", "Background", "Background color", "Text", "Text color", "Contrast check", "Opening line", "Closing line", "Logo", "Other brand links"];
const SCENE = ["Title", "What this scene shows", "Start at", "Steps to follow", "Narration", "On-screen labels"];

export function parseBrief(text: string): Imported {
  const s = sections(clean(text)), p = fields(s.project, PROJECT), b = fields(s.brand, BRAND), unknown: string[] = [];
  const one = (from: Record<string, string[]>, label: string, max: number) => {
    const value = unquote((from[label] ?? []).map((l) => unquote(unbullet(l))).filter(Boolean).join(" "));
    if (value && missing(value)) { unknown.push(label); return ""; }
    return clip(value, max);
  };
  const list = (label: string, items: number, max: number) => (p[label] ?? []).map((l) => clip(unbullet(l), max)).filter((l) => l && !missing(l)).slice(0, items);

  const color = (name: string) => {
    const line = s.brand.find((l) => new RegExp(`^(?:[-*•]\\s*)?${name}(?:\\s+colou?r)?\\s*(?:\\([^)]*\\))?\\s*[:=-]`, "i").test(l));
    return /#[0-9a-f]{6}\b/i.exec(line ?? "")?.[0]?.toUpperCase() ?? "";
  };
  const colors = { primaryColor: color("accent"), backgroundColor: color("background"), textColor: color("text") };
  const brandName = one(b, "Brand kit name", 80);
  const brand = brandName && colors.primaryColor && colors.backgroundColor && colors.textColor
    ? { name: brandName, ...colors, openingLine: one(b, "Opening line", 120), closingLine: one(b, "Closing line", 120), logoUrl: firstUrl((b["Logo"] ?? []).join(" ")) }
    : null;

  const tone = one(p, "Tone", 40).toLowerCase();
  const seconds = Number(/\d+/.exec(one(p, "Target length", 200))?.[0]);
  return {
    name: one(p, "Project name", 120),
    applicationUrl: firstUrl(one(p, "Your app's web address", 2048)) || clip(one(p, "Your app's web address", 2048).split(/\s/)[0] ?? "", 2048),
    audience: one(p, "Who is it for?", 500),
    primaryWorkflow: one(p, "What should the video show?", 1000),
    objective: one(p, "What should viewers understand or do?", 1000),
    featuresEmphasize: list("Features to emphasize", 20, 160),
    featuresExclude: list("Features or pages to leave out", 20, 160),
    callToAction: one(p, "Call to action", 120),
    durationSeconds: seconds ? Math.min(DURATION_LIMITS.max, Math.max(DURATION_LIMITS.min, seconds)) : null,
    tone: tone.startsWith("clear") ? "clear" : tone.startsWith("confident") ? "confident" : tone.startsWith("friendly") ? "friendly" : tone.startsWith("technical") ? "technical" : null,
    pronunciations: (p["Pronunciation"] ?? []).flatMap((l) => {
      const [from, ...to] = unbullet(l).split("=").map((x) => unquote(x.trim()));
      return from && to[0] ? [{ from: clip(from, 80), to: clip(to[0], 120) }] : [];
    }).slice(0, 50),
    brand,
    scenes: scenes(s.script),
    unknown,
  };
}

function scenes(lines: string[]): ImportedScene[] {
  const blocks: { heading: string; lines: string[] }[] = [];
  for (const line of lines) {
    const m = /^(?:[-*•]\s*)?scene\s*\d+\s*(?:[:.)—–-]\s*(.*))?$/i.exec(line);
    if (m) blocks.push({ heading: m[1] ?? "", lines: [] });
    else blocks.at(-1)?.lines.push(line);
  }
  return blocks.slice(0, 10).flatMap((block) => {
    const f = fields(block.lines, SCENE);
    const text = (label: string, max: number) => { const v = unquote((f[label] ?? []).map(unbullet).filter(Boolean).join(" ")); return missing(v) ? "" : clip(v, max); };
    const title = unquote(block.heading) || text("Title", 160);
    const steps = (f["Steps to follow"] ?? []).map((l) => clip(unbullet(l), 200)).filter((l) => l && !missing(l)).slice(0, 12);
    const narration = text("Narration", 1500);
    if (!title || (!steps.length && !narration)) return [];
    const labels = (f["On-screen labels"] ?? []).flatMap((l) => l.match(/"[^"]+"/g) ?? [unbullet(l)]).map((l) => clip(unquote(l), 80)).filter((l) => l && !missing(l)).slice(0, 3);
    return [{ title: clip(title, 160), goal: text("What this scene shows", 500) || clip(title, 500), startUrl: firstUrl((f["Start at"] ?? []).join(" ")), steps: steps.length ? steps : ["Rest on this page"], narration, labels }];
  });
}
