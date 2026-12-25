import { z } from "zod";
import { parseApplicationUrl } from "@brag/security";

export const MAX_LINKS = 8, MAX_LINK_TEXT = 6000;
export const referenceLink = z.object({ url: z.string(), kind: z.enum(["marketing", "link"]), title: z.string(), text: z.string() });
export type ReferenceLink = z.infer<typeof referenceLink>;
export const toLinks = (value: unknown): ReferenceLink[] => z.array(referenceLink).catch([]).parse(value);

/** Addresses that carry a key or a sign-in code are never fetched or saved. */
const SECRET = /[?&#](?:[\w-]*(?:token|secret|password|passwd|apikey|api_key|signature)|key|code|auth|sig|session)=/i;
const FOUND = /(?<![\w@./-])(?:https?:\/\/[^\s<>"'`]+|(?:[a-z0-9-]+\.)+[a-z]{2,24}(?![\w@-])(?:\/[^\s<>"'`]*)?)/gi;
const FILE_NAME = /^[^/]+\.(?:pdf|png|jpe?g|gif|svg|webp|docx?|xlsx?|pptx?|txt|md|csv|zip|mp4|mov|html?|js|ts|json)$/i;

/** Every web address in whatever was pasted, sentences included. https only, no duplicates. */
export function findLinks(text: string): { links: string[]; refused: string[] } {
  const links: string[] = [], refused: string[] = [];
  for (const [match] of text.matchAll(FOUND)) {
    const raw = match.replace(/[.,;:!?)\]}]+$/, "");
    if (FILE_NAME.test(raw)) continue;
    const full = /^https?:\/\//i.test(raw) ? raw.replace(/^http:/i, "https:") : `https://${raw}`;
    if (SECRET.test(full)) { refused.push(raw.slice(0, 80)); continue; }
    try { const { href } = parseApplicationUrl(full, null); if (!links.includes(href)) links.push(href); }
    catch { refused.push(raw.slice(0, 80)); }
  }
  return { links, refused };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "-", ndash: "-", rsquo: "'", middot: " " };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
  const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
const squeeze = (s: string) => decode(s).replace(/[ \t\r\f\v\u00a0]+/g, " ").replace(/ ?\n[\n ]*/g, "\n").trim();

/** The words a visitor would read. Scripts, styles and markup are dropped. */
export function pageText(body: string, type: string): { title: string; text: string } {
  if (/^text\/plain/i.test(type)) return { title: "", text: squeeze(body).slice(0, MAX_LINK_TEXT) };
  if (!/html/i.test(type)) return { title: "", text: "" };
  const title = squeeze(/<title[^>]*>([^<]{0,300})/i.exec(body)?.[1] ?? "").slice(0, 160);
  const description = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{0,600})/i.exec(body)?.[1] ?? "";
  const words = body.replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|section|article|tr|header|footer)>|<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, " ");
  return { title, text: squeeze(`${description}\n${words}`).slice(0, MAX_LINK_TEXT) };
}
