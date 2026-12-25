/**
 * Reads a company's public website and proposes a brand: name, lines, colour, logo, and the
 * other companies it lists. Page content is data. It only ever fills form fields a person reviews.
 */
import { siteColors, type Swatch } from "./colors";

export interface Page { url: string; status: number; type: string; body: Uint8Array }
export type Fetcher = (url: string, o?: { maxBytes?: number; timeoutMs?: number }) => Promise<Page>;

export interface Company { name: string; website: string }
export interface Suggestion {
  website: string; name: string; openingLines: string[]; closingLines: string[];
  accent: string | null; background: string | null; text: string | null; certain: boolean; swatches: Swatch[]; fonts: string[];
  logo: Logo | null; logos: Logo[];
}
export interface Logo { url: string; dataUrl: string }
export interface Scan { brand: Suggestion; portfolio: Company[] }

const PERSONAL = new Set(["gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "live.com", "msn.com", "icloud.com", "me.com",
  "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "mail.com", "zoho.com", "yandex.com", "hey.com", "fastmail.com", "comcast.net"]);
/** The company website an email address points to, or null for a personal mailbox. */
export function websiteFromEmail(email: string): string | null {
  const domain = email.split("@")[1]?.trim().toLowerCase();
  return domain && domain.includes(".") && !PERSONAL.has(domain) ? domain : null;
}

/** Accepts "acme.com" or a full address. Always the https home page. */
export function homePage(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`);
    return u.hostname.includes(".") ? `https://${u.hostname}/` : null;
  } catch { return null; }
}

/** The site a brand belongs to: "app.acme.com" and "www.acme.com" are both "acme.com". */
export function brandSite(address: string): string | null {
  const home = homePage(address);
  return home ? new URL(home).hostname.replace(/^(www|app|my|dashboard|portal)\.(?=[^.]+\.)/, "") : null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", rsquo: "’", middot: "·" };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
  const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
}).replace(/\s+/g, " ").trim();

type Attrs = Record<string, string>;
const tags = (html: string, name: string): Attrs[] => [...html.matchAll(new RegExp(`<${name}\\b([^>]{0,4000})>`, "gi"))].map((m) =>
  Object.fromEntries([...m[1]!.matchAll(/([a-z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].map((a) => [a[1]!.toLowerCase(), decode(a[2] ?? a[3] ?? a[4] ?? "")])));
const meta = (metas: Attrs[], key: string) => metas.find((m) => (m.property ?? m.name)?.toLowerCase() === key)?.content ?? "";

const domainLabel = (url: string) => { const l = new URL(url).hostname.replace(/^www\./, "").split(".")[0]!; return l.charAt(0).toUpperCase() + l.slice(1); };
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Cut at a sentence, clause or word so a line fits the 120-character limit without trailing off. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max + 1);
  const at = Math.max(head.lastIndexOf(". "), head.lastIndexOf(", "), head.lastIndexOf("; "));
  return head.slice(0, at > max / 2 ? at : head.lastIndexOf(" ")).replace(/[\s,;:.]+$/, "");
}

/** A site's theme colour is often its near-black or white page colour, which would vanish as an accent. */
const showsUp = (hex: string) => {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return false;
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Math.max(...c) >= 0x60 && Math.min(...c) <= 0xd8;
};

export interface PageFacts { name: string; openingLines: string[]; closingLines: string[]; accent: string | null; logos: string[] }
export function readPage(html: string, url: string): PageFacts {
  const metas = tags(html, "meta");
  const title = decode(/<title[^>]*>([^<]{0,500})</i.exec(html)?.[1] ?? "");
  const parts = title.split(/\s+[|–—·•:-]\s+/).map((p) => p.trim()).filter(Boolean);
  const host = squash(domainLabel(url));
  const named = parts.find((p) => squash(p).includes(host) || host.includes(squash(p)));
  const name = clip(meta(metas, "og:site_name") || named || parts[0] || domainLabel(url), 80);
  const tagline = parts.filter((p) => squash(p) !== squash(name)).join(", ");
  const description = meta(metas, "og:description") || meta(metas, "description");
  const sentence = description.split(/(?<=[.!?])\s+/)[0]?.replace(/\.$/, "") ?? "";
  const h1 = decode((/<h1\b[^>]*>([\s\S]{0,600}?)<\/h1>/i.exec(html)?.[1] ?? "").replace(/<[^>]*>/g, " "));
  const unique = (list: string[]) => [...new Set(list.map((s) => clip(s.trim(), 120)).filter((s) => s.length > 2))];
  const domain = new URL(url).hostname.replace(/^www\./, "");
  const theme = meta(metas, "theme-color");

  const abs = (v: string | undefined) => { try { return v ? new URL(v, url).href : null; } catch { return null; } };
  const links = tags(html, "link");
  const rel = (r: RegExp) => links.filter((l) => r.test(l.rel ?? "") && !/\.(svg|ico)(\?|$)/i.test(l.href ?? ""))
    .sort((a, b) => parseInt(b.sizes ?? "0", 10) - parseInt(a.sizes ?? "0", 10)).map((l) => l.href);
  const ld = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => /"logo"\s*:\s*(?:\{[^}]*?"url"\s*:\s*)?"([^"]+)"/.exec(m[1]!)?.[1]);
  const logos = [...ld, meta(metas, "og:logo"), ...rel(/apple-touch-icon/i), ...rel(/(^|\s)icon(\s|$)/i), "/apple-touch-icon.png", "/favicon.png"]
    .map((v) => abs(v || undefined)).filter((v): v is string => !!v);

  return {
    name,
    openingLines: unique([`Meet ${name}`, tagline, h1, sentence]).slice(0, 4),
    closingLines: unique([`See more at ${domain}`, `Try ${name} today`, `Get started at ${domain}`]),
    accent: showsUp(theme) ? theme.toUpperCase() : null,
    logos: [...new Set(logos)],
  };
}

const sameSite = (a: string, b: string) => {
  const base = (u: string) => new URL(u).hostname.split(".").slice(-2).join(".");
  return base(a) === base(b);
};
const NOT_A_COMPANY = /(^|\.)(google|googleapis|gstatic|youtube|youtu|facebook|instagram|linkedin|twitter|x|tiktok|github|calendly|vercel|cloudflare|stripe|apple|w3|schema|wikipedia|reddit|medium|substack|discord|slack|zoom|hubspot|typeform|notion|figma|react|reactjs|radix-ui|mozilla|npmjs)\.[a-z.]+$/i;
const unescapeJs = (s: string) => s.replace(/\\(["'\\])/g, "$1").replace(/\\u([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

function company(name: string, href: string, own: string): Company | null {
  const website = homePage(href);
  const n = clip(decode(name), 80);
  if (!website || !n || sameSite(website, own) || NOT_A_COMPANY.test(new URL(website).hostname)) return null;
  return { name: n, website };
}

/** Sites built in the browser keep their company list in a script: {name:"…", …, website:"https://…"}. */
export function companiesInScript(js: string, own: string): Company[] {
  const found: (Company & { rank: number })[] = [];
  for (const m of js.matchAll(/\bwebsite"?:\s*"(https:\/\/[^"\\\s]+)"/g)) {
    const before = js.slice(Math.max(0, m.index - 3000), m.index);
    const names = [...before.matchAll(/\{\s*"?name"?:\s*"((?:[^"\\]|\\.){2,80})"/g)];
    const name = names.at(-1)?.[1];
    if (!name) continue;
    const c = company(unescapeJs(name), m[1]!, own);
    const rank = /^[^{}]{0,200}?marketRank"?:\s*(\d+)/.exec(js.slice(m.index + m[0].length))?.[1];
    if (c) found.push({ ...c, rank: rank ? Number(rank) : Infinity });
  }
  return found.sort((a, b) => a.rank - b.rank).map(({ name, website }) => ({ name, website }));
}

/** Outbound links on a page that lists companies. */
export function companiesInLinks(html: string, own: string): Company[] {
  const out: Company[] = [];
  for (const m of html.matchAll(/<a\b([^>]{0,2000})>([\s\S]{0,600}?)<\/a>/gi)) {
    const href = /href\s*=\s*["'](https:\/\/[^"']+)["']/i.exec(m[1]!)?.[1];
    if (!href) continue;
    const inner = m[2]!;
    const text = decode(inner.replace(/<[^>]*>/g, " "));
    const alt = /alt\s*=\s*"([^"]+)"/i.exec(inner)?.[1] ?? "";
    const label = alt.replace(/\s*logo$/i, "") || (text.length <= 40 && !/^(visit|learn|view|read|website|more|see)\b/i.test(text) ? text : "") || domainLabel(href);
    const c = company(label, href, own);
    if (c) out.push(c);
  }
  return out;
}
const LISTING = /href\s*=\s*["']([^"']*\/(?:portfolio|ventures|brands|companies|our-companies|clients|work)\/?)["']/i;

const text = (p: Page) => new TextDecoder().decode(p.body);
const ok = (p: Page) => p.status >= 200 && p.status < 300;

export function sniffImage(b: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  const at = (i: number, s: string) => [...s].every((c, j) => b[i + j] === c.charCodeAt(0));
  if (b[0] === 0x89 && at(1, "PNG")) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return at(0, "RIFF") && at(8, "WEBP") ? "image/webp" : null;
}

/** Up to three different images that could be the logo, best guess first. */
async function findLogos(urls: string[], fetch: Fetcher): Promise<Logo[]> {
  const found = await Promise.all(urls.slice(0, 5).map(async (url): Promise<Logo | null> => {
    try {
      const r = await fetch(url, { maxBytes: 300_000, timeoutMs: 4000 });
      const type = ok(r) && sniffImage(r.body);
      return type ? { url: r.url, dataUrl: `data:${type};base64,${Buffer.from(r.body).toString("base64")}` } : null;
    } catch { return null; }
  }));
  return [...new Map(found.flatMap((l) => (l ? [[l.dataUrl, l] as const] : []))).values()].slice(0, 3);
}

/** The page's own stylesheets. One that can't be read is skipped. */
async function stylesheets(html: string, url: string, fetch: Fetcher): Promise<string[]> {
  const hrefs = tags(html, "link").filter((l) => /(^|\s)stylesheet(\s|$)/i.test(l.rel ?? "") && l.href).flatMap((l) => {
    try { const u = new URL(l.href!, url).href; return sameSite(u, url) ? [u] : []; } catch { return []; }
  }).slice(0, 4);
  const read = await Promise.all(hrefs.map((h) => fetch(h, { maxBytes: 1_000_000, timeoutMs: 4000 }).then((r) => (ok(r) ? text(r) : "")).catch(() => "")));
  return read.filter(Boolean);
}

/** The brand for one website. Throws if the home page can't be read. */
export async function suggestBrand(website: string, fetch: Fetcher): Promise<{ brand: Suggestion; html: string; url: string }> {
  const page = await fetch(website, { maxBytes: 2_000_000, timeoutMs: 6000 });
  if (!ok(page)) throw new Error(`The site answered ${page.status}`);
  const html = text(page);
  const facts = readPage(html, page.url);
  const { logos, ...rest } = facts;
  const [images, css] = await Promise.all([findLogos(logos, fetch), stylesheets(html, page.url, fetch)]);
  const colors = siteColors(html, css);
  // The stylesheet's brand color beats theme-color, which is usually the page color.
  const accent = colors.accent ?? rest.accent;
  // theme-color alone is a hint, not a named brand color, so it stays a candidate to approve.
  const swatches = accent && !colors.candidates.some((c) => c.hex === accent) ? [{ hex: accent, role: "Accent" }, ...colors.candidates] : colors.candidates;
  return { brand: { ...rest, accent, background: colors.background, text: colors.text, certain: colors.certain, swatches, fonts: colors.fonts, website, logo: images[0] ?? null, logos: images }, html, url: page.url };
}

export async function scanSite(website: string, fetch: Fetcher): Promise<Scan> {
  const { brand, html, url } = await suggestBrand(website, fetch);
  let found: Company[] = [];
  const listing = LISTING.exec(html)?.[1];
  if (listing) {
    try {
      const u = new URL(listing, url).href;
      if (sameSite(u, url)) { const p = await fetch(u, { maxBytes: 2_000_000 }); if (ok(p)) found = companiesInLinks(text(p), url); }
    } catch { /* The listing page is optional. */ }
  }
  // Browser-rendered sites have no links in their HTML, so read their own scripts.
  const scripts = tags(html, "script").map((s) => s.src).filter((s): s is string => !!s).slice(0, 4);
  const fromScripts: Company[] = [];
  for (const src of scripts) {
    try {
      const u = new URL(src, url).href;
      if (!sameSite(u, url)) continue;
      const p = await fetch(u, { maxBytes: 4_000_000, timeoutMs: 8000 });
      if (ok(p)) fromScripts.push(...companiesInScript(text(p), url));
    } catch { /* A script that can't be read is skipped. */ }
  }
  const all = fromScripts.length >= found.length ? [...fromScripts, ...found] : [...found, ...fromScripts];
  const seen = new Set<string>();
  const portfolio = all.filter((c) => { const k = new URL(c.website).hostname.replace(/^www\./, ""); return !seen.has(k) && !!seen.add(k); });
  // One or two outbound links are partners or badges, not a portfolio.
  return { brand, portfolio: portfolio.length >= 3 ? portfolio.slice(0, 40) : [] };
}
