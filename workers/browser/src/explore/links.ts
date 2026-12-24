import { looksMutating } from "@brag/security";

const SECRET_PARAM = /token|secret|password|passwd|session|signature|^sig$|^code$|^key$|api_?key|auth/i;
const FILE = /\.(pdf|zip|gz|tar|dmg|exe|msi|pkg|csv|xlsx?|docx?|pptx?|png|jpe?g|gif|svg|webp|mp[34]|mov|webm|ics|xml|json)$/i;

/** One address per page: no fragment, and no query values that look like credentials. */
export function cleanUrl(input: string): string {
  const u = new URL(input);
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (SECRET_PARAM.test(k)) u.searchParams.delete(k);
  return u.href.slice(0, 2048);
}
/** Pages that differ only by record, such as /contacts/1 and /contacts/2, share a shape. */
export function pageShape(url: string): string {
  const u = new URL(url);
  return u.origin + u.pathname.replace(/\/(\d+|[0-9a-f]{8,}(-[0-9a-f]{4,})*|[0-9a-f-]{36})(?=\/|$)/gi, "/:id").replace(/\/+$/, "");
}
export const PAGES_PER_SHAPE = 2;

// Opening a "New contact" form is a read. These words are only a problem when something is submitted.
const opensForm = (s: string) => s.replace(/\b(new|add|create|register|start)\b/gi, " ").trim();

export type LinkDecision = { follow: true; url: string } | { follow: false; reason: "outside" | "may_change_data" | "file" | "unsupported"; detail: string };
/**
 * Following a link is a GET, but some apps change data on GET ("/logout", "/items/3/delete"). When the
 * label or address suggests that, the link is skipped instead of guessed at.
 */
export function decideLink(label: string, href: string, allowedOrigins: readonly string[]): LinkDecision {
  let u: URL;
  try { u = new URL(href); } catch { return { follow: false, reason: "unsupported", detail: "an address that couldn't be read" }; }
  if (!/^https?:$/.test(u.protocol)) return { follow: false, reason: "unsupported", detail: `a ${u.protocol.replace(":", "")} link` };
  if (!allowedOrigins.includes(u.origin)) return { follow: false, reason: "outside", detail: u.origin };
  if (FILE.test(u.pathname)) return { follow: false, reason: "file", detail: u.pathname };
  const text = opensForm(label), path = opensForm(decodeURIComponentSafe(u.pathname).replace(/[/_.-]+/g, " "));
  if ((text !== "" && looksMutating(text)) || (path !== "" && looksMutating(path))) return { follow: false, reason: "may_change_data", detail: label || u.pathname };
  return { follow: true, url: cleanUrl(u.href) };
}
const decodeURIComponentSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
