import { pageObservation } from "@brag/contracts";
import { DestinationError, fetchPublic, type PublicResponse } from "@brag/security";
import { pageText } from "./links";

/**
 * A quick look at an app before Brag spends time and AI on a video of it. No AI, no worker: a few public pages
 * and fixed rules. It catches obviously unfinished things. It can't judge design, or anything behind a sign-in.
 * It only warns; the founder decides.
 */
export type Depth = "app" | "overview";
export interface SeenPage { path: string; status: number; title: string; text: string; scripted?: boolean; partial?: boolean; signIn?: boolean }
export interface Readiness { verdict: "ready" | "issues" | "unknown"; reasons: string[] }

const MAX_LINKS = 6, THIN = 40;
/** A look must never change data or download anything. */
const RISKY = /log[-_ ]?out|sign[-_ ]?out|delete|remove|destroy|unsubscribe|cancel|revoke|disconnect|deactivate|reset|export|download|approve|confirm|accept|archive|impersonate/i;
const FILE = /\.(pdf|zip|gz|csv|xlsx?|docx?|pptx?|png|jpe?g|gif|svg|webp|mp4|webm|mp3|dmg|exe|pkg|xml|json|txt|ics|ico|css|js)$/i;
const BOT_CHECK = /security checkpoint|just a moment|verify(ing)? (that )?you('| a)re (a )?human|checking your browser|captcha/i;

const SIGNS: [RegExp, (path: string, found: string) => string][] = [
  [/lorem ipsum|dolor sit amet/i, (p) => `${p} still has "lorem ipsum" filler text.`],
  [/your (text|content|headline|tagline|company name) (goes )?here|\[(your|insert)[^\]]{0,40}\]/i, (p, f) => `${p} still has placeholder text: "${f}".`],
  [/under construction|coming soon/i, (p, f) => `${p} says "${f}".`],
  [/get started by editing|welcome to nginx|edit src\/app|learn react\b|vite \+ react/i, (p) => `${p} still shows a starter template page.`],
  [/application error: a (client|server)-side exception|unhandled runtime error|internal server error|cannot get \/|deployment_not_found/i, (p, f) => `${p} shows an error: "${f}".`],
  [/this domain is for sale|buy this domain|domain (has been )?parked/i, (p) => `${p} is a parked domain, not your app.`],
];
const STARTER_TITLE = /^(document|create next app|vite app|react app|vite \+ react( \+ ts)?|untitled)$/i;

/** The first page given is the home page. */
export function judge(pages: SeenPage[], depth: Depth): Readiness {
  const home = pages[0];
  if (!home) return { verdict: "unknown", reasons: ["Brag couldn't look at any page."] };
  if (home.status === 401 || home.status === 403 || home.status === 429 || BOT_CHECK.test(`${home.title} ${home.text.slice(0, 600)}`))
    return { verdict: "unknown", reasons: ["Your app turned away the quick look, so Brag couldn't judge it."] };
  if (home.status >= 400) return { verdict: "issues", reasons: [`The home page answers with an error (${home.status}).`] };

  const reasons: string[] = [];
  for (const page of pages) {
    const where = page.path === "/" ? "The home page" : page.path;
    if (page.status >= 400) {
      if (page.status === 404 || page.status === 410 || page.status >= 500) reasons.push(`A link on your home page is broken: ${page.path} (error ${page.status}).`);
      continue;
    }
    for (const [sign, say] of SIGNS) {
      const found = sign.exec(`${page.title}\n${page.text}`);
      if (found) reasons.push(say(where, found[0]));
    }
  }
  if (depth === "app" && STARTER_TITLE.test(home.title.trim())) reasons.push(`The browser tab still says "${home.title.trim()}".`);

  const words = home.text.split(/\s+/).filter(Boolean).length;
  // A sign-in page is short by nature, and what's behind it wasn't seen.
  const wall = words < THIN && !!home.signIn;
  // A page that draws itself in the browser looks empty to a plain fetch, so that says nothing about the app.
  if (words < THIN && !home.scripted && !home.partial && !wall && depth === "app") reasons.push("The home page is almost empty.");
  const unique = [...new Set(reasons)].slice(0, 6);
  if (unique.length) return { verdict: "issues", reasons: unique };
  if (words < THIN && home.scripted) return { verdict: "unknown", reasons: ["Your app builds its pages in the browser, so a quick look can't judge it. \"Read my app\" can."] };
  if (wall) return { verdict: "unknown", reasons: ["Your app opens on a sign-in, so a quick look can't see what's behind it."] };
  return { verdict: "ready", reasons: [] };
}

/** Same-site pages linked from the home page, safe to open. */
export function homeLinks(html: string, base: string): string[] {
  const home = new URL(base), out = new Set<string>();
  for (const [, href] of html.matchAll(/<a\b[^>]*?\shref=["']([^"'#]+)/gi)) {
    let url: URL;
    try { url = new URL(href!.replace(/&amp;/g, "&"), home); } catch { continue; }
    if (url.origin !== home.origin || url.search || url.pathname === home.pathname || url.pathname === "/") continue;
    if (RISKY.test(url.pathname) || FILE.test(url.pathname)) continue;
    out.add(url.href.split("#")[0]!);
    if (out.size >= MAX_LINKS) break;
  }
  return [...out];
}

/** What "Read my app" saw, after the browser drew each page. Only part of the words, so a short page isn't held against it. */
export function fromReading(rows: { url: string; title: string; observation: unknown }[], address: string): SeenPage[] {
  const pages = rows.flatMap((row) => {
    const o = pageObservation.safeParse(row.observation);
    if (!o.success) return [];
    const { headings, outputs, emptyStates, errors, controls } = o.data;
    return [{ path: new URL(row.url).pathname, status: 200, title: row.title, text: [...headings, ...outputs, ...emptyStates, ...errors, ...controls.map((c) => c.name)].join("\n"), partial: true }];
  });
  const home = new URL(address).pathname;
  return pages.sort((a, b) => Number(b.path === home) - Number(a.path === home));
}

type Fetch = (url: string) => Promise<PublicResponse>;
const look: Fetch = (url) => fetchPublic(url, { timeoutMs: 5000, maxBytes: 2_000_000 });

function seen(url: string, r: PublicResponse): SeenPage & { html: string } {
  const html = new TextDecoder().decode(r.body);
  return { path: new URL(url).pathname, status: r.status, ...pageText(html, r.type), scripted: /<script\b/i.test(html), signIn: /type=["']?password/i.test(html), html };
}

/** Only public https addresses are opened; fetchPublic refuses the rest. An overview video looks at the home page alone. */
export async function checkReadiness(address: string, depth: Depth = "app", get: Fetch = look): Promise<Readiness> {
  let home: SeenPage & { html: string };
  try { home = seen(address, await get(address)); }
  catch (e) {
    if (e instanceof DestinationError) return { verdict: "unknown", reasons: ["Brag couldn't take a quick look at this address."] };
    return { verdict: "issues", reasons: ["Your app's home page didn't answer."] };
  }
  const links = depth === "app" && home.status < 400 ? homeLinks(home.html, address) : [];
  // A linked page that can't be fetched at all says too little to report.
  const rest = await Promise.all(links.map((url) => get(url).then((r) => seen(url, r), () => null)));
  return judge([home, ...rest.filter((p) => p !== null)], depth);
}
