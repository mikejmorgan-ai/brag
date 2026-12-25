import { existsSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { BlockedError, CAPTURE_VIEWPORT, JobError, type BlockedCode, type JobKind } from "@brag/contracts";
import { checkBrowserEnv, openSession, type BrowserSession } from "@brag/browser";
import { saveArtifact, type JobContext } from "@brag/jobs";
import { authorizeAction, createNetworkPolicy, DestinationError, fixtureOrigin, resolvePublic, type NetworkPolicy, type Resolver } from "@brag/security";
import { describePage } from "./findings.ts";
import { readPage, SIGN_IN_PATH, type PageRead } from "./observe.ts";

type Ctx = JobContext<"explore">;
type StoppedBy = "done" | "max_pages" | "max_actions" | "max_seconds";
interface Visit { url: string; path: string; read: PageRead; shot: Buffer; at: string }

/** GET links that could still change something or start a download. Brag doesn't open them. */
const RISKY = /(log|sign)[-_ ]?out|\b(delete|remove|destroy|unsubscribe|cancel|revoke|disconnect|deactivate|reset|export|download|approve|confirm|accept|archive|impersonate)\b/i;
const FILE = /\.(pdf|zip|gz|csv|xlsx?|docx?|pptx?|png|jpe?g|gif|svg|webp|mp4|webm|mp3|dmg|exe|pkg|xml|json|txt|ics)$/i;
const SECRET_PARAM = /[?&](token|key|code|secret|signature|sig|invite|ticket)=/i;
const SIGN_IN_HOST = /(^|\.)(auth0\.com|okta\.com|clerk\.accounts\.dev|accounts\.google\.com|login\.microsoftonline\.com|workos\.com|authkit\.app|onelogin\.com)$|^(auth|login|signin|sso|accounts|id|identity)\./i;

const canonical = (href: string) => { const u = new URL(href); return u.origin + u.pathname; };
/** One example of each kind of page is enough: /contacts/1 and /contacts/2 show the same thing. */
const shape = (href: string) => { const u = new URL(href); return u.origin + u.pathname.replace(/\/(\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{16,})(?=\/|$)/gi, "/*").replace(/(.)\/$/, "$1"); };

let envCheck: Promise<boolean> | undefined;
/** Once per worker: proves on this machine that Chromium holds none of the worker's secrets. */
async function cleanEnvironment(): Promise<boolean> {
  try {
    const report = await checkBrowserEnv();
    const ok = report.processes > 0 && report.leaked.length === 0;
    console.log(JSON.stringify({ time: new Date().toISOString(), level: ok ? "info" : "error", msg: "chromium environment checked", ok, ...report }));
    return ok;
  } catch (e) {
    console.log(JSON.stringify({ time: new Date().toISOString(), level: "error", msg: "chromium environment check failed", error: String(e).slice(0, 300) }));
    return false;
  }
}
/** Fails closed: no page is opened unless the browser is there and was shown to hold no secrets. */
export const browserUnavailable = async (): Promise<Partial<Record<JobKind, BlockedCode>>> =>
  existsSync(chromium.executablePath()) && (process.platform !== "linux" || (await (envCheck ??= cleanEnvironment().then((ok) => { if (!ok) envCheck = undefined; return ok; })))) ? {} : { explore: "browser_unavailable", rehearse_scene: "browser_unavailable", capture_scene: "browser_unavailable" };

export function createExploreHandler(options: { resolver?: Resolver } = {}) {
  return async function explore(ctx: Ctx) {
    const { db, job, payload } = ctx;
    const { data: connection, error } = await db.from("application_connections").select()
      .eq("id", payload.connectionId).eq("project_id", job.project_id).eq("workspace_id", job.workspace_id).maybeSingle();
    if (error) throw new JobError("database", "The assessment settings couldn't be read.", true);
    if (!connection || connection.status === "revoked") throw new JobError("connection_missing", "This assessment was replaced. Start a new one.");
    const setStatus = async (status: "verified" | "blocked", code: string | null, detail: string | null) => {
      const r = await db.from("application_connections").update({ status, blocked_code: code, status_detail: detail?.slice(0, 1000) ?? null, ...(status === "verified" ? { verified_at: new Date().toISOString() } : {}) }).eq("id", connection.id);
      if (r.error) throw new JobError("database", "The assessment status couldn't be saved.", true);
    };
    try {
      const { data: brief } = await db.from("project_briefs").select("authorized_origins").eq("project_id", job.project_id).maybeSingle();
      // Both lists are the user's own saved settings. The narrower one wins.
      const allowed = connection.allowed_origins.filter((o) => brief?.authorized_origins.includes(o));
      let policy: NetworkPolicy, base: URL;
      try {
        base = new URL(connection.base_url);
        if (!allowed.includes(base.origin)) throw new BlockedError("origin_not_authorized");
        policy = createNetworkPolicy({ allowedOrigins: allowed, dependencyOrigins: connection.dependency_origins });
        if (base.origin !== fixtureOrigin()) await resolvePublic(base.hostname, options.resolver);
      } catch (e) {
        if (e instanceof DestinationError) throw new BlockedError(e.code, e.message);
        throw e;
      }
      const result = await crawl(ctx, base, policy, options.resolver);
      await setStatus("verified", null, result.notes);
      return result.summary;
    } catch (e) {
      if (e instanceof BlockedError && !ctx.signal.aborted) await setStatus("blocked", e.code, e.message);
      throw e;
    }
  };
}

async function crawl(ctx: Ctx, base: URL, policy: NetworkPolicy, resolver?: Resolver) {
  const { log, signal } = ctx;
  const { maxPages, maxActions, maxSeconds } = ctx.payload.limits;
  const deadline = Date.now() + maxSeconds * 1000;
  let session: BrowserSession;
  try { session = await openSession({ policy, allowWrites: () => false, ...(resolver ? { resolver } : {}) }); }
  catch (e) {
    if (/executable doesn't exist/i.test(String(e))) throw new BlockedError("browser_unavailable");
    throw e;
  }
  const close = () => void session.close();
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    const visits: Visit[] = [], signIns: Visit[] = [];
    const queue = [canonical(base.href)], shapes = new Set([shape(base.href)]), skipped = new Set<string>();
    let actions = 0, opened = 0, stoppedBy: StoppedBy = "done";
    while (queue.length) {
      signal.throwIfAborted();
      if (opened >= maxPages) { stoppedBy = "max_pages"; break; }
      if (opened > 0 && actions >= maxActions) { stoppedBy = "max_actions"; break; }
      if (opened > 0 && Date.now() >= deadline) { stoppedBy = "max_seconds"; break; }
      const url = queue.shift()!, first = opened === 0;
      const decision = authorizeAction({ kind: "navigate", url }, { mode: "explore", allowedOrigins: policy.allowedOrigins, allowedMutations: [] }, base.origin);
      if (!decision.allowed) continue;
      opened++;
      if (!first) actions++;
      const outcome = await open(session.page, url, policy, Math.max(3_000, Math.min(20_000, deadline - Date.now())));
      signal.throwIfAborted();
      if ("problem" in outcome) {
        if (first) throw outcome.problem;
        await log("explore.skipped", `Couldn't read ${new URL(url).pathname}: ${outcome.problem.message}`, {}, "warn");
        continue;
      }
      const { read, at } = outcome, seenUrl = canonical(session.page.url()), path = new URL(seenUrl).pathname;
      shapes.add(shape(seenUrl));
      if (![...visits, ...signIns].some((v) => v.url === seenUrl)) {
        const shot = await session.page.screenshot({ type: "jpeg", quality: 82, animations: "disabled", timeout: 15_000 });
        (read.signIn ? signIns : visits).push({ url: seenUrl, path, read, shot, at });
        await log(read.signIn ? "explore.sign_in" : "explore.page", read.signIn ? `${path} asks for a sign-in. Brag doesn't sign in.` : `Read ${path}`);
      }
      for (const l of read.links) {
        const next = new URL(l.href);
        if (!policy.allowedOrigins.includes(next.origin)) continue;
        if (l.risky || RISKY.test(`${l.label} ${next.pathname.replace(/[-_/]/g, " ")} ${next.pathname}`) || FILE.test(next.pathname) || SECRET_PARAM.test(next.search)) { skipped.add(next.pathname); continue; }
        if (shapes.has(shape(l.href))) continue;
        shapes.add(shape(l.href));
        queue.push(canonical(l.href));
      }
    }
    if (skipped.size) await log("explore.skipped", `Didn't open ${skipped.size} ${skipped.size === 1 ? "link that" : "links that"} may change data or download a file`);
    // A sign-in page alone tells us nothing about the product, so it isn't an assessment.
    if (visits.length === 0) throw new BlockedError("authenticated_capture_unavailable");
    const hosts = [...new Set(session.blocked.filter((b) => b.reason.startsWith("request outside")).map((b) => { try { return new URL(b.url).host; } catch { return ""; } }).filter(Boolean))].slice(0, 12);
    const notes = [
      signIns.length ? "Part of the app needs a sign-in, so Brag only saw the public pages." : "",
      hosts.length ? `Pages tried to load from other addresses that Brag didn't open: ${hosts.join(", ")}. Screenshots may look incomplete.` : "",
    ].filter(Boolean).join(" ");
    if (hosts.length) await log("explore.blocked_hosts", `Didn't load from ${hosts.join(", ")}`, { hosts }, "warn");
    signal.throwIfAborted();
    const saved = await save(ctx, [...visits, ...signIns]);
    return { summary: { ...saved, actions, stoppedBy }, notes: notes || null };
  } catch (e) {
    // Closing the browser on abort makes Playwright throw; report the real reason.
    signal.throwIfAborted();
    throw e;
  } finally { signal.removeEventListener("abort", close); await session.close(); }
}

async function open(page: Page, url: string, policy: NetworkPolicy, timeout: number): Promise<{ read: PageRead; at: string } | { problem: Error }> {
  let target = url;
  // Request events also report server redirects, which interception doesn't see.
  const track = (r: { isNavigationRequest(): boolean; url(): string; frame(): unknown }) => { try { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) target = r.url(); } catch { /* popup without a frame */ } };
  page.on("request", track);
  try {
    let status = 0;
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout });
      status = response?.status() ?? 0;
      await page.waitForLoadState("networkidle", { timeout: Math.min(5_000, timeout) }).catch(() => {});
    } catch (e) {
      const left = leftApp(target, policy);
      if (left) return { problem: left };
      return { problem: /timeout/i.test(String(e)) ? new JobError("page_timeout", "The page took too long to load.", true) : new JobError("page_unreachable", "The page couldn't be opened.", true) };
    }
    const left = leftApp(target, policy) ?? leftApp(page.url(), policy);
    if (left) return { problem: left };
    if (status === 401) return { problem: new BlockedError("authenticated_capture_unavailable") };
    const at = new Date().toISOString();
    const read = await readPage(page);
    if (status === 403 && !read.signIn) return { problem: new JobError("access_refused", "The site refused Brag's browser. You can write the outline yourself.") };
    if (status >= 500) return { problem: new JobError("page_error", `The app answered with an error (${status}).`, true) };
    if (status >= 400 && !read.signIn) return { problem: new JobError("page_error", `The app answered with an error (${status}).`) };
    return { read, at };
  } finally { page.off("request", track); }
}

function leftApp(target: string, policy: NetworkPolicy): BlockedError | null {
  if (!/^https?:/.test(target)) return null;
  const u = new URL(target);
  if (policy.allowedOrigins.includes(u.origin)) return null;
  return SIGN_IN_HOST.test(u.hostname) || SIGN_IN_PATH.test(u.pathname) ? new BlockedError("authenticated_capture_unavailable")
    : new BlockedError("origin_not_authorized", `The app sends visitors to ${u.origin}, which isn't this project's address. Use that address instead if it's yours.`);
}

async function save(ctx: Ctx, visits: Visit[]) {
  const { db, job } = ctx;
  const scope = { workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id };
  const check = (r: { error: { message: string } | null }) => { if (r.error) { console.error(JSON.stringify({ msg: "assessment not saved", job: job.id, error: r.error.message })); throw new JobError("database", "The assessment couldn't be saved.", true); } };
  // A second attempt replaces whatever the first one left. Findings go with their pages.
  check(await db.from("workflows").delete().eq("job_id", job.id));
  check(await db.from("application_pages").delete().eq("job_id", job.id));
  let findings = 0;
  for (const v of visits) {
    ctx.signal.throwIfAborted();
    if (v.shot[0] !== 0xff || v.shot[1] !== 0xd8) throw new JobError("screenshot_invalid", "A screenshot couldn't be taken.", true);
    const shot = await saveArtifact(db, job, { kind: "page_screenshot", body: v.shot, mimeType: "image/jpeg", ...CAPTURE_VIEWPORT, metadata: { path: v.path } });
    const page = await db.from("application_pages").insert({ ...scope, connection_id: ctx.payload.connectionId, url: v.url, title: v.read.title, observation: v.read.observation, screenshot_artifact_id: shot.id, observed_at: v.at }).select("id").single();
    check(page);
    const described = describePage(v.path, v.read.observation, v.read.forms);
    if (!described.findings.length) continue;
    const rows = await db.from("application_findings").insert(described.findings.map((f) => ({ ...scope, page_id: page.data!.id, claim: f.claim, evidence_status: f.evidenceStatus,
      observation_ref: f.observationRef, confidence: f.confidence, limitations: f.limitations, observed_at: v.at }))).select("id,claim");
    check(rows);
    findings += rows.data!.length;
    if (described.workflows.length) check(await db.from("workflows").insert(described.workflows.map((w) => ({ ...scope, name: w.name, steps: w.steps, prerequisites: w.prerequisites,
      evidence_status: "inferred" as const, finding_ids: rows.data!.filter((r) => w.from.includes(r.claim)).map((r) => r.id) }))));
  }
  return { pages: visits.length, findings };
}
