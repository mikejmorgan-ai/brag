import { errors, type Page, type Request } from "playwright";
import { BlockedError, JobError, type BlockedCode, type Database, type JobResult, type Json } from "@brag/contracts";
import { elementFacts, openSession, type BrowserSession } from "@brag/browser";
import { saveArtifact, type JobContext } from "@brag/jobs";
import { authorizeAction, canNavigate, createNetworkPolicy, DestinationError, fixtureOrigin, parseApplicationUrl, resolvePublic, type ActionPolicy, type NetworkPolicy, type Resolver } from "@brag/security";
import { findingsFor, pageName, resolvePointer, workflowCandidates, type PageRecord } from "./findings.ts";
import { cleanUrl, decideLink, pageShape, PAGES_PER_SHAPE } from "./links.ts";
import { newlyShown, readPage, takeSnapshot, type PageReading } from "./observe.ts";

type Ctx = JobContext<"explore">;
type Connection = Database["public"]["Tables"]["application_connections"]["Row"];
const LOGIN_PATH = /(^|\/)(log-?in|sign-?in|auth|authorize|oauth2?|sso|saml2?|session)(\/|$)/i;
const LOGIN_HOST = /^(accounts?|auth|login|signin|sso|id|identity)\.|\.(auth0|okta|oktapreview|onelogin|clerk|workos|authkit|stytch)\.|\.(clerk\.accounts\.dev|authkit\.app|amazoncognito\.com|b2clogin\.com)$/i;
const LOGIN_WORDS = /^(sign|log) ?in\b/i;
const NEEDS_LOGIN = "Your app asks visitors to sign in, and Brag never signs in for you. Write the outline yourself; you'll still record your own screen.";
const HUMAN_CHECK = /verify (that )?you('| a)re (a )?human|are you a robot|just a moment|attention required|complete the captcha/i;
// Not data changes, but not ours to press either.
const LEAVE_ALONE = /\b(accept|agree|allow|consent|cookies?|decline|like|follow|vote|join|call|chat|print|download)\b/i;

/** Stops before anything was observed: the connection itself can't be used. */
class ConnectionBlocked extends Error {
  readonly code: BlockedCode | null; readonly detail: string;
  constructor(code: BlockedCode | null, detail: string) { super(detail); this.code = code; this.detail = detail; }
}

export function createExploreHandler(options: { resolver?: Resolver } = {}) {
  return async (ctx: Ctx): Promise<JobResult<"explore">> => {
    const { db, job, payload } = ctx;
    const { data: connection } = await db.from("application_connections").select().eq("id", payload.connectionId)
      .eq("project_id", job.project_id).eq("workspace_id", job.workspace_id).maybeSingle();
    if (!connection) throw new JobError("connection_missing", "This application connection no longer exists. Connect the app again.");
    try {
      const result = await explore(ctx, connection, options.resolver);
      const { error } = await db.from("application_connections").update({ status: "verified", verified_at: new Date().toISOString(), blocked_code: null, status_detail: null }).eq("id", connection.id);
      if (error) throw new JobError("save_failed", "The connection's status couldn't be saved.", true);
      return result;
    } catch (e) {
      if (!(e instanceof ConnectionBlocked) || ctx.signal.aborted) throw e;
      await db.from("application_connections").update({ status: "blocked", blocked_code: e.code, status_detail: e.detail, verified_at: null }).eq("id", connection.id);
      if (e.code) throw new BlockedError(e.code, e.detail);
      throw new JobError("connection_refused", e.detail);
    }
  };
}
export const exploreHandler = createExploreHandler();

/** The user's saved settings, narrowed to what both the brief and the connection authorize. */
async function authorize({ db, job }: Ctx, c: Connection, resolver?: Resolver): Promise<{ start: URL; policy: NetworkPolicy; actions: ActionPolicy }> {
  if (c.access_mode !== "public") throw new ConnectionBlocked("authenticated_capture_unavailable", NEEDS_LOGIN);
  if (c.status === "revoked") throw new ConnectionBlocked("origin_not_authorized", "Access to this app was withdrawn.");
  const { data: brief } = await db.from("project_briefs").select("authorized_origins").eq("project_id", job.project_id).single();
  if (!brief) throw new JobError("brief_missing", "This project has no brief.");
  try {
    const start = parseApplicationUrl(c.base_url);
    const allowedOrigins = c.allowed_origins.filter((o) => brief.authorized_origins.includes(o));
    if (!allowedOrigins.includes(start.origin)) throw new DestinationError("origin_not_authorized", `${start.origin} isn't the address saved for this project.`);
    const policy = createNetworkPolicy({ allowedOrigins, dependencyOrigins: c.dependency_origins });
    if (start.origin !== fixtureOrigin()) await resolvePublic(start.hostname, resolver);
    return { start, policy, actions: { mode: "explore", allowedOrigins: policy.allowedOrigins, allowedMutations: [] } };
  } catch (e) {
    if (e instanceof DestinationError) throw new ConnectionBlocked(e.code, e.message);
    throw e;
  }
}

async function explore(ctx: Ctx, connection: Connection, resolver?: Resolver): Promise<JobResult<"explore">> {
  const { db, job, signal, log, payload: { limits } } = ctx;
  const { start, policy, actions } = await authorize(ctx, connection, resolver);
  // A second attempt starts clean instead of mixing two partial readings.
  await db.from("workflows").delete().eq("job_id", job.id);
  await db.from("application_findings").delete().eq("job_id", job.id);
  await db.from("application_pages").delete().eq("job_id", job.id);

  const deadline = Date.now() + limits.maxSeconds * 1000;
  let session: BrowserSession;
  try { session = await openSession({ policy, allowWrites: () => false, resolver }); }
  catch (e) { if (/Executable doesn't exist|Failed to launch|No usable sandbox/i.test(String(e))) throw new BlockedError("browser_unavailable"); throw e; }
  const close = () => { void session.close(); };
  signal.addEventListener("abort", close, { once: true });

  const { page } = session;
  // Nothing on a page may hold the job: every wait below is short, and the limits are checked between them.
  page.setDefaultTimeout(5000);
  const network = trackNetwork(page);
  const records: (PageRecord & { id: string })[] = [];
  const queue: string[] = [cleanUrl(start.href)], known = new Set(queue), shapes = new Map<string, number>();
  let clicks = 0, findingCount = 0, stoppedBy: JobResult<"explore">["stoppedBy"] = "done";
  const findingIds = new Map<string, string[]>();
  const enqueue = (url: string) => { if (!known.has(url)) { known.add(url); queue.push(url); } };
  const outOfTime = () => Date.now() >= deadline;

  const visit = async (url: string) => {
    network.redirect = null;
    try {
      const r = await page.goto(url, { waitUntil: "domcontentloaded", timeout: Math.max(1000, Math.min(20_000, deadline - Date.now())) });
      // A refused redirect can still "load": what arrives is the proxy's own refusal, not the app.
      const landed = [network.redirect, page.url()].find((u) => u && !canNavigate(policy, u));
      if (landed) return { status: null, problem: { outside: landed } };
      await network.quiet();
      return { status: r?.status() ?? null, problem: null };
    } catch (e) {
      signal.throwIfAborted();
      const outside = network.redirect && !canNavigate(policy, network.redirect) ? network.redirect : null;
      return { status: null, problem: outside ? { outside } : { timeout: e instanceof errors.TimeoutError } };
    }
  };

  try {
    while (queue.length) {
      signal.throwIfAborted();
      if (records.length >= limits.maxPages) { stoppedBy = "max_pages"; break; }
      if (outOfTime()) { stoppedBy = "max_seconds"; break; }
      const url = queue.shift()!;
      const shape = pageShape(url);
      if ((shapes.get(shape) ?? 0) >= PAGES_PER_SHAPE) { await log("explore.skipped", `Skipped ${new URL(url).pathname}: enough similar pages were read`, { url }); continue; }
      const landing = records.length === 0;
      const { status, problem } = await visit(url);
      if (problem) {
        const outside = problem.outside && /^https?:/.test(problem.outside) ? new URL(problem.outside) : null;
        if (landing && outside && (LOGIN_HOST.test(outside.hostname) || LOGIN_PATH.test(outside.pathname))) throw new ConnectionBlocked("authenticated_capture_unavailable", NEEDS_LOGIN);
        if (landing) throw new ConnectionBlocked(outside ? "origin_not_authorized" : null, outside
          ? `Your app's address leads to ${outside.origin}, which Brag wasn't given. If that's where your app lives, enter it as your app's web address and look again.`
          : problem.timeout ? "The app didn't respond in time." : "The app couldn't be opened.");
        await log("explore.skipped", outside ? `Skipped ${new URL(url).pathname}: it leads to ${outside.origin}, which isn't part of this app's address` : `Skipped ${new URL(url).pathname}: it didn't load`, { url }, "warn");
        continue;
      }
      const finalUrl = cleanUrl(page.url());
      if (records.some((r) => r.url === finalUrl)) continue;
      known.add(finalUrl);

      let reading: PageReading, title: string, png: Buffer;
      try {
        reading = await readPage(page, status);
        title = (await page.title()).slice(0, 300);
        png = await page.screenshot({ type: "png", animations: "disabled", timeout: 15_000 });
      } catch (e) {
        signal.throwIfAborted();
        if (!(e instanceof errors.TimeoutError) && !/navigat|context was destroyed|detached/i.test(String(e))) throw e;
        if (landing) throw new ConnectionBlocked(null, "The app opened but kept changing, so Brag couldn't read it.");
        await log("explore.skipped", `Skipped ${new URL(url).pathname}: it kept changing while Brag read it`, { url }, "warn");
        continue;
      }
      if (landing) refuseIfClosed(reading, status, title, finalUrl);
      shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
      const observedAt = new Date().toISOString();
      const shot = await saveArtifact(db, job, { kind: "page_screenshot", body: png, mimeType: "image/png", width: png.readUInt32BE(16), height: png.readUInt32BE(20), metadata: { url: finalUrl } });
      const record: PageRecord = { url: finalUrl, title, observation: reading.observation, observedAt, tried: [] };

      await followLinks(ctx, record, reading, policy.allowedOrigins, enqueue);
      stoppedBy = (await tryControls(record, finalUrl)) ?? stoppedBy;
      signal.throwIfAborted();

      const saved = await db.from("application_pages").insert({ workspace_id: job.workspace_id, project_id: job.project_id, connection_id: connection.id, job_id: job.id,
        url: record.url, title, observation: record.observation, screenshot_artifact_id: shot.id, observed_at: observedAt }).select("id").single();
      if (saved.error) throw new JobError("save_failed", "A page that was read couldn't be saved.", true);
      const findings = findingsFor(record, landing);
      if (findings.some((f) => resolvePointer(record.observation, f.observationRef!) === undefined)) throw new Error("finding refers to nothing in its observation");
      if (findings.length) {
        const rows = await db.from("application_findings").insert(findings.map((f) => ({ workspace_id: job.workspace_id, project_id: job.project_id, page_id: saved.data.id, job_id: job.id,
          claim: f.claim, evidence_status: f.evidenceStatus, observation_ref: f.observationRef, confidence: f.confidence, limitations: f.limitations, observed_at: f.observedAt }))).select("id");
        if (rows.error) throw new JobError("save_failed", "Findings couldn't be saved.", true);
        findingCount += rows.data.length;
        findingIds.set(record.url, rows.data.map((r) => r.id));
      }
      records.push({ ...record, id: saved.data.id });
      await log("explore.page", `Read “${pageName(record)}” and saved ${findings.length} findings`, { url: record.url });
    }
    if (records.length === 0) throw new ConnectionBlocked(null, "The app couldn't be opened.");

    const workflows = workflowCandidates(records);
    if (workflows.length) {
      const { error } = await db.from("workflows").insert(workflows.map((w) => ({ workspace_id: job.workspace_id, project_id: job.project_id, job_id: job.id, name: w.name.slice(0, 160),
        steps: JSON.parse(JSON.stringify(w.steps)) as NonNullable<Json>, prerequisites: w.prerequisites, evidence_status: "inferred" as const, finding_ids: findingIds.get(w.pageUrl) ?? [] })));
      if (error) throw new JobError("save_failed", "Candidate workflows couldn't be saved.", true);
    }
    const reasons = new Map<string, number>();
    for (const b of session.blocked) reasons.set(b.reason, (reasons.get(b.reason) ?? 0) + 1);
    for (const [reason, n] of reasons) await log("explore.blocked", `Stopped ${n} ${n === 1 ? "request" : "requests"}: ${reason}`, { reason, urls: [...new Set(session.blocked.filter((b) => b.reason === reason).map((b) => b.url))].slice(0, 10) }, "warn");
    // Pages can look broken without these. The founder decides whether to allow them; nothing here widens access.
    const hosts = [...new Set(session.blocked.filter((b) => b.reason === "request outside the authorized origins" && b.url.startsWith("https://")).map((b) => new URL(b.url).origin))].slice(0, 20);
    if (hosts.length) await log("explore.missing_files", `Didn't load files from ${hosts.length} other ${hosts.length === 1 ? "site" : "sites"}, so pages may look incomplete`, { hosts }, "warn");
    const why = { done: "Every reachable page was read", max_pages: `Stopped at the limit of ${limits.maxPages} pages, with ${queue.length} left`, max_actions: `Used all ${limits.maxActions} allowed clicks`, max_seconds: `Stopped at the ${limits.maxSeconds}-second limit, with ${queue.length} pages left` }[stoppedBy];
    await log("explore.stopped", why, { stoppedBy, notVisited: queue.slice(0, 20) });
    return { pages: records.length, findings: findingCount, actions: clicks, stoppedBy };
  } catch (e) {
    // Closing the browser on cancellation surfaces as a Playwright error; report the real reason.
    signal.throwIfAborted();
    throw e;
  } finally {
    signal.removeEventListener("abort", close);
    await session.close();
  }

  /** Presses only buttons and tabs the shared policy allows while exploring. Returns the limit that cut it short, if any. */
  async function tryControls(record: PageRecord, url: string): Promise<"max_actions" | "max_seconds" | null> {
    const o = record.observation, skipped: string[] = [], same: string[] = [];
    const names = [...new Set(o.controls.filter((c) => (c.role === "button" || c.role === "tab") && !c.disabled && c.name).map((c) => `${c.role}\n${c.name}`))];
    let limited: "max_actions" | "max_seconds" | null = null;
    for (const entry of names) {
      const [role, name] = entry.split("\n") as ["button" | "tab", string];
      signal.throwIfAborted();
      const matches = page.getByRole(role, { name, exact: true }).filter({ visible: true });
      const count = await matches.count();
      if (count === 0) continue;
      if (count > 1) { same.push(`${count} named “${name}”`); continue; }
      const decision = authorizeAction({ kind: "click", target: { by: "role", role, name, exact: true } }, actions, new URL(page.url()).origin, await elementFacts(matches));
      if (!decision.allowed || LEAVE_ALONE.test(name)) { skipped.push(`“${name}”`); continue; }
      if (outOfTime()) { limited = "max_seconds"; break; }
      if (clicks >= limits.maxActions) { limited = "max_actions"; break; }
      const before = await takeSnapshot(page);
      clicks++;
      try { await matches.click({ timeout: 5000 }); } catch { signal.throwIfAborted(); await log("explore.skipped", `“${name}” couldn't be clicked`, { url }); continue; }
      await network.quiet();
      signal.throwIfAborted();
      const moved = cleanUrl(page.url());
      const shown = canNavigate(policy, moved) ? newlyShown(before, await takeSnapshot(page)) : [];
      if (moved !== url && canNavigate(policy, moved)) enqueue(moved);
      if (shown.length && moved === url && o.outputs.length < 60) {
        const text = `After “${name.slice(0, 80)}”: ${shown.join("; ")}`;
        o.outputs.push(text.length > 300 ? `${text.slice(0, 299)}…` : text);
        record.tried.push({ name, outputIndex: o.outputs.length - 1 });
      }
      await log("explore.action", shown.length ? `Chose “${name}” and the page changed` : moved !== url ? `Chose “${name}” and another page opened` : `Chose “${name}”; nothing visible changed`, { url });
      if (shown.length || moved !== url) { const back = await visit(url); if (back.problem) break; }
    }
    if (skipped.length) await log("explore.skipped", `Left ${skipped.length} controls alone on “${pageName(record)}” because they may change something: ${skipped.slice(0, 8).join(", ")}`, { url, controls: skipped.slice(0, 40) });
    if (same.length) await log("explore.skipped", `Didn't guess between controls with the same name on “${pageName(record)}”: ${same.slice(0, 5).join(", ")}`, { url });
    return limited;
  }
}

/** Never tries to get past a sign-in page or a bot check. */
function refuseIfClosed(r: PageReading, status: number | null, title: string, url: string) {
  const words = [title, ...r.observation.headings, ...r.observation.outputs.slice(0, 5)].join(" ");
  if (HUMAN_CHECK.test(words)) throw new ConnectionBlocked(null, "The app asked for proof that a person is visiting. Brag doesn't get around those checks. Use a demo address without one.");
  const elsewhere = r.links.filter((l) => l.label && !LOGIN_PATH.test(safePath(l.href))).length;
  // Some sign-in pages ask only for an email address and send a link.
  const asksWho = r.passwordField || (r.observation.inputs.some((i) => i.type === "email") && [title, ...r.observation.headings].some((h) => LOGIN_WORDS.test(h)));
  if (status === 401 || (asksWho && (LOGIN_PATH.test(new URL(url).pathname) || elsewhere < 3)))
    throw new ConnectionBlocked("authenticated_capture_unavailable", NEEDS_LOGIN);
  if (status !== null && status >= 400) throw new ConnectionBlocked(null, `The app answered with an error (status ${status}). Check the address.`);
}
const safePath = (u: string) => { try { return new URL(u).pathname; } catch { return ""; } };

async function followLinks({ log }: Ctx, record: PageRecord, reading: PageReading, allowed: readonly string[], enqueue: (url: string) => void) {
  const skipped = { outside: new Set<string>(), may_change_data: new Set<string>(), file: new Set<string>(), unsupported: new Set<string>() };
  for (const l of reading.links) {
    const d = decideLink(l.label, l.href, allowed);
    if (d.follow) enqueue(d.url); else skipped[d.reason].add(d.detail.slice(0, 120));
  }
  const why = { outside: "outside your app", may_change_data: "opening them may change something", file: "they are files", unsupported: "they aren't web pages" };
  for (const [reason, items] of Object.entries(skipped) as [keyof typeof skipped, Set<string>][])
    if (items.size) await log("explore.skipped", `Skipped links on “${pageName(record)}” because ${reason === "outside" ? "they lead " : ""}${why[reason]}: ${[...items].slice(0, 5).join(", ")}`, { url: record.url, reason, links: [...items].slice(0, 40) });
}

/** Waits for the page's own requests to settle, which also covers results loaded after a click. */
function trackNetwork(page: Page) {
  const open = new Set<Request>();
  let changed = Date.now();
  const state = { redirect: null as string | null, quiet };
  page.on("request", (r) => {
    open.add(r); changed = Date.now();
    try { if (r.isNavigationRequest() && r.frame() === page.mainFrame() && r.redirectedFrom()) state.redirect = r.url(); } catch { /* A new window has no frame yet. */ }
  });
  const done = (r: Request) => { open.delete(r); changed = Date.now(); };
  page.on("requestfinished", done); page.on("requestfailed", done);
  page.on("framenavigated", (f) => { if (f === page.mainFrame()) { open.clear(); changed = Date.now(); } });
  async function quiet(settleMs = 350, maxMs = 5000) {
    const end = Date.now() + maxMs;
    changed = Date.now();
    while (Date.now() < end && (open.size > 0 || Date.now() - changed < settleMs)) await new Promise((r) => setTimeout(r, 50));
  }
  return state;
}
