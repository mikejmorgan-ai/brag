import type { Page } from "playwright";
import { pageObservation, type PageObservation } from "@brag/contracts";
import { looksMutating } from "@brag/security";

export interface FormSeen { fields: string[]; submit: string | null; hasPassword: boolean; hasEmail: boolean; get: boolean }
export interface PageRead {
  title: string;
  observation: PageObservation;
  /** How inputs and controls belong together. Used for guesses, never stored as something observed. */
  forms: FormSeen[];
  /** Same-page links in the order a visitor meets them, menus first. */
  links: { label: string; href: string; menu: boolean; risky: boolean }[];
  signIn: boolean;
}

const LIMITS = { headings: 60, links: 100, controls: 200, inputs: 100, outputs: 60, small: 20 };

/** Fixed, Brag-authored read of the visible page. It clicks nothing, types nothing and never copies typed values. */
async function readDom(page: Page) {
  // The TypeScript runner wraps named functions in a helper that doesn't exist inside the page.
  await page.evaluate("globalThis.__name ??= (f) => f");
  return page.evaluate((max) => {
    const clean = (s: string | null | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.opacity !== "0";
    };
    const byIds = (ids: string | null) => (ids ?? "").split(/\s+/).map((id) => (id && document.getElementById(id)?.textContent) || "").join(" ");
    const name = (el: Element) => clean(el.getAttribute("aria-label") || byIds(el.getAttribute("aria-labelledby")) || (el as HTMLElement).innerText
      || (el instanceof HTMLInputElement ? el.value : "") || el.querySelector("img[alt]")?.getAttribute("alt") || el.getAttribute("title"), 200);
    const all = (sel: string) => [...document.querySelectorAll(sel)].filter(visible);

    const forms = [...document.forms];
    const headings = all("h1, h2, h3, [role=heading]").map((e) => clean((e as HTMLElement).innerText, 200)).filter(Boolean).slice(0, max.headings);
    const links = (all("a[href]") as HTMLAnchorElement[]).map((a) => ({
      label: name(a), href: a.href, menu: !!a.closest("nav, header, [role=navigation]"),
      risky: ["data-method", "data-turbo-method", "data-confirm", "onclick", "download"].some((x) => a.hasAttribute(x)),
    })).filter((l) => l.label && /^https?:/.test(l.href)).slice(0, 400);
    const controls = all("button, [role=button], [role=tab], [role=switch], input[type=submit], input[type=button], summary").map((e) => {
      const b = e as HTMLButtonElement;
      const submits = (e instanceof HTMLButtonElement || e instanceof HTMLInputElement) && !!b.form && b.type === "submit";
      return { role: e.getAttribute("role") || "button", name: name(e), disabled: !!b.disabled || e.getAttribute("aria-disabled") === "true",
        submits, writes: submits && b.form!.method !== "get", form: submits ? forms.indexOf(b.form!) : -1 };
    }).slice(0, max.controls);
    const inputs = (all("input:not([type=submit]):not([type=button]):not([type=hidden]):not([type=image]), select, textarea") as HTMLInputElement[]).map((i) => ({
      label: clean((i.labels?.length ? [...i.labels].map((l) => l.innerText).join(" ") : "") || i.getAttribute("aria-label") || byIds(i.getAttribute("aria-labelledby")) || i.placeholder || i.name, 200),
      type: clean(i.tagName === "INPUT" ? i.type : i.tagName.toLowerCase(), 40), required: i.required, form: i.form ? forms.indexOf(i.form) : -1,
    })).slice(0, max.inputs);
    const tables = all("table").map((t) => {
      const heads = [...t.querySelectorAll("th")].map((h) => clean(h.textContent, 60)).filter(Boolean).slice(0, 8);
      return heads.length ? `Table: ${heads.join(", ")}` : "";
    });
    const status = all("[role=status], output").map((e) => clean((e as HTMLElement).innerText, 300));
    const leaves = all("p, td, li, div, span").filter((e) => e.children.length === 0).map((e) => clean(e.textContent, 300));
    return {
      title: clean(document.title, 200), headings, links, controls, inputs,
      outputs: [...tables, ...status].filter(Boolean).slice(0, max.outputs),
      emptyStates: [...new Set(leaves.filter((t) => t.length < 160 && /^(no \w+( \w+)? (yet|found|here|available)|nothing (here|to|yet)|you (don['’]t|haven['’]t|have no) )/i.test(t)))].slice(0, max.small),
      errors: all("[role=alert]").map((e) => clean((e as HTMLElement).innerText, 300)).filter(Boolean).slice(0, max.small),
      forms: forms.map((f) => ({ get: f.method === "get" })),
    };
  }, LIMITS);
}

const SIGN_IN = /\b(sign|log) ?in\b|\bcontinue with (google|microsoft|github|apple|email|sso)\b/i;
export const SIGN_IN_PATH = /(^|\/)(log-?in|sign-?in|auth|authorize|sso|oauth2?|session\/new|users\/sign_in)(\/|$)/i;
const bare = (href: string) => { const u = new URL(href); return (u.origin + u.pathname).slice(0, 2048); };

export async function readPage(page: Page): Promise<PageRead> {
  const d = await readDom(page);
  const forms: FormSeen[] = d.forms.map((f, i) => {
    const fields = d.inputs.filter((x) => x.form === i);
    return { get: f.get, fields: fields.map((x) => x.label).filter(Boolean), submit: d.controls.find((c) => c.form === i && c.name)?.name ?? null,
      hasPassword: fields.some((x) => x.type === "password"), hasEmail: fields.some((x) => x.type === "email" || /e-?mail/i.test(x.label)) };
  });
  const signUp = d.headings.some((h) => /\b(sign ?up|create (an |your )?account|register|get started)\b/i.test(h));
  const asksPassword = d.inputs.some((i) => i.type === "password");
  const says = d.headings.some((h) => SIGN_IN.test(h)) || d.controls.some((c) => SIGN_IN.test(c.name));
  // A "Sign in" link in a menu isn't a wall. A password box, or a sign-in page asking for an email, is.
  const signIn = asksPassword || (says && !signUp && (SIGN_IN_PATH.test(new URL(page.url()).pathname) || d.inputs.some((i) => i.type === "email")) && d.outputs.length === 0);
  const seen = new Set<string>();
  const observation = pageObservation.parse({
    headings: d.headings,
    navigation: d.links.map((l) => ({ label: l.label, href: bare(l.href) })).filter((l) => { const k = `${l.label} ${l.href}`; return !seen.has(k) && !!seen.add(k); }).slice(0, LIMITS.links),
    controls: d.controls.map((c) => ({ role: c.role.slice(0, 40), name: c.name, disabled: c.disabled, looksMutating: c.writes || looksMutating(c.name) })),
    inputs: d.inputs.map(({ label, type, required }) => ({ label, type, required })),
    outputs: d.outputs, emptyStates: d.emptyStates, errors: d.errors,
    prerequisites: signIn ? ["Sign-in required"] : [],
  });
  return { title: d.title, observation, forms, signIn, links: [...d.links].sort((a, b) => Number(b.menu) - Number(a.menu)) };
}

/** Resolves the JSON pointers used as observation_ref. Undefined means the reference is invalid. */
export function resolvePointer(root: unknown, pointer: string): unknown {
  if (!pointer.startsWith("/")) return undefined;
  return pointer.slice(1).split("/").reduce<unknown>((at, key) =>
    at !== null && typeof at === "object" && Object.hasOwn(at, key) ? (at as Record<string, unknown>)[key] : undefined, root);
}
