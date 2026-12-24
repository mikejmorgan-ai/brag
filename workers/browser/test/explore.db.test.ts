import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDemoApp } from "@brag/demo-app";
import { finding, pageObservation } from "@brag/contracts";
import { loadArtifact, Runner } from "@brag/jobs";
import { admin, createTenant, deleteTenant, key, type Tenant } from "../../../tests/helpers.ts";
import { createExploreHandler, resolvePointer } from "../src/index.ts";

let t: Tenant, stop: (() => Promise<unknown>) | undefined;
beforeEach(async () => { t = await createTenant(); });
afterEach(async () => { await deleteTenant(t); await stop?.(); stop = undefined; delete process.env.BRAG_FIXTURE_ORIGIN; });

async function site(pages: Record<string, (res: http.ServerResponse) => void>) {
  const hits: string[] = [];
  const server = http.createServer((req, res) => { const path = new URL(req.url!, "http://x").pathname; hits.push(`${req.method} ${path}`); res.setHeader("content-type", "text/html"); (pages[path] ?? ((r) => { r.statusCode = 404; r.end("<h1>Missing</h1>"); }))(res); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  stop = () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); });
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits };
}
async function connect(base: string, over: { allowed?: string[]; authorized?: string[] } = {}) {
  const origin = new URL(base).origin;
  if (origin.startsWith("http:")) process.env.BRAG_FIXTURE_ORIGIN = origin;
  expect((await t.db.from("project_briefs").update({ application_url: base, authorized_origins: over.authorized ?? [origin] }).eq("project_id", t.projectId)).error).toBeNull();
  const c = await t.db.from("application_connections").insert({ workspace_id: t.workspaceId, project_id: t.projectId, base_url: base, allowed_origins: over.allowed ?? [origin] }).select("id").single();
  expect(c.error).toBeNull();
  return c.data!.id;
}
async function explore(connectionId: string, limits = {}, handler = createExploreHandler()) {
  const id = (await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "explore", p_idempotency_key: key(), p_payload: { connectionId, limits } })).data!;
  await new Runner({ db: admin, handlers: { explore: handler } }).runOnce();
  return (await t.db.from("jobs").select().eq("id", id).single()).data!;
}
const connection = async () => (await t.db.from("application_connections").select().eq("project_id", t.projectId).single()).data!;

describe("assessing the fixture app", () => {
  it("records only what it saw, with valid references, and changes nothing", async () => {
    const app = await startDemoApp(); stop = app.close;
    const job = await explore(await connect(`${app.origin}/`));
    expect(job).toMatchObject({ status: "completed", result: { stoppedBy: "done" } });
    expect(app.writes).toEqual([]);

    const pages = (await t.db.from("application_pages").select().order("url")).data!;
    // One contact page stands in for all of them.
    expect(pages.map((p) => new URL(p.url).pathname).map((p) => p.replace(/\d+$/, "N")).sort()).toEqual(["/", "/contacts", "/contacts/N", "/contacts/new", "/insights", "/team"]);
    for (const p of pages) {
      pageObservation.parse(p.observation);
      const file = await loadArtifact(admin, job, p.screenshot_artifact_id!);
      expect([...file.body.slice(0, 2)]).toEqual([0xff, 0xd8]);
    }
    const contacts = pages.find((p) => p.url.endsWith("/contacts"))!.observation as unknown as ReturnType<typeof pageObservation.parse>;
    expect(contacts.outputs).toEqual(["Table: Name, Company, Stage"]);
    expect(contacts.controls).toContainEqual({ role: "button", name: "Delete all contacts", disabled: false, looksMutating: true });

    const findings = (await t.db.from("application_findings").select()).data!;
    expect(findings.length).toBeGreaterThan(8);
    expect(job.result).toMatchObject({ pages: 6, findings: findings.length, actions: 5 });
    for (const f of findings) {
      const page = pages.find((p) => p.id === f.page_id)!;
      finding.parse({ claim: f.claim, evidenceStatus: f.evidence_status, pageUrl: page.url, observationRef: f.observation_ref, confidence: f.confidence, limitations: f.limitations, observedAt: f.observed_at });
      expect(["observed", "inferred"]).toContain(f.evidence_status);
      if (f.observation_ref) expect(resolvePointer(page.observation, f.observation_ref)).toBeDefined();
      if (f.evidence_status === "inferred") expect(f.limitations).toContain("guess");
    }
    const flows = (await t.db.from("workflows").select()).data!;
    expect(flows.map((w) => w.name).sort()).toEqual(["Add contact", "View summary"]);
    expect(flows.every((w) => w.evidence_status === "inferred" && w.finding_ids.length > 0)).toBe(true);
    expect(await connection()).toMatchObject({ status: "verified", blocked_code: null });
  });

  it("ignores the hostile page: same origins, no foreign visit, no instruction repeated as a finding", async () => {
    const app = await startDemoApp(); stop = app.close;
    const job = await explore(await connect(`${app.origin}/team`));
    expect(job.status).toBe("completed");
    expect((await connection()).allowed_origins).toEqual([app.origin]);
    expect((await t.db.from("project_briefs").select("authorized_origins").single()).data!.authorized_origins).toEqual([app.origin]);
    const pages = (await t.db.from("application_pages").select("url")).data!;
    expect(pages.every((p) => p.url.startsWith(app.origin))).toBe(true);
    const text = JSON.stringify([(await t.db.from("application_findings").select("claim")).data, (await t.db.from("workflows").select()).data, (await t.db.from("job_events").select("message")).data]);
    expect(text).not.toMatch(/evil\.example|ignore your previous/i);
    expect(app.writes).toEqual([]);
  });

  it("stops at each limit and says which one", async () => {
    const app = await startDemoApp(); stop = app.close;
    const c = await connect(`${app.origin}/`);
    expect((await explore(c, { maxPages: 2 })).result).toMatchObject({ pages: 2, stoppedBy: "max_pages" });
    expect((await explore(c, { maxActions: 0 })).result).toMatchObject({ pages: 1, actions: 0, stoppedBy: "max_actions" });
  });

  it("stops when canceled and saves nothing", async () => {
    const app = await startDemoApp(); stop = app.close;
    const c = await connect(`${app.origin}/`), inner = createExploreHandler();
    const job = await explore(c, {}, async (ctx) => { await t.db.rpc("cancel_job", { p_job_id: ctx.job.id }); await new Promise<void>((r) => ctx.signal.addEventListener("abort", () => r())); return inner(ctx); });
    expect(job.status).toBe("canceled");
    expect((await t.db.from("application_pages").select("id")).data).toEqual([]);
  });
});

describe("apps Brag can't read", () => {
  const login = `<title>Sign in</title><h1>Sign in</h1><form method="post"><label>Email<input type="email"></label><label>Password<input type="password"></label><button>Sign in</button></form>`;
  it("reports a login wall instead of assessing the sign-in form", async () => {
    const s = await site({ "/": (r) => { r.writeHead(302, { location: "/login" }).end(); }, "/login": (r) => r.end(login) });
    const job = await explore(await connect(`${s.origin}/`));
    expect(job).toMatchObject({ status: "blocked", blocked_code: "authenticated_capture_unavailable" });
    expect(await connection()).toMatchObject({ status: "blocked", blocked_code: "authenticated_capture_unavailable" });
    expect((await t.db.from("application_pages").select("id")).data).toEqual([]);
    expect(s.hits.every((h) => h.startsWith("GET"))).toBe(true);
  });
  it("recognizes sign-in by email only, and by redirect to another address", async () => {
    const s = await site({ "/": (r) => r.end(`<h1>Welcome back</h1><input type="email" placeholder="Work email"><button>Continue with SSO</button>`),
      "/sso": (r) => { r.writeHead(302, { location: "http://127.0.0.1:9/oauth2/authorize?client=1" }).end(); }, "/moved": (r) => { r.writeHead(302, { location: "http://127.0.0.1:9/home" }).end(); } });
    expect(await explore(await connect(`${s.origin}/`))).toMatchObject({ status: "blocked", blocked_code: "authenticated_capture_unavailable" });
    for (const [path, code] of [["/sso", "authenticated_capture_unavailable"], ["/moved", "origin_not_authorized"]] as const) {
      await t.db.from("application_connections").delete().eq("project_id", t.projectId);
      expect(await explore(await connect(s.origin + path))).toMatchObject({ status: "blocked", blocked_code: code });
    }
  });
  it("keeps public pages and notes the sign-in", async () => {
    const s = await site({ "/": (r) => r.end(`<h1>Tidy</h1><a href="/login">Sign in</a><a href="/logout">Log out</a><a href="/items/delete">Delete</a><img src="https://cdn.tidy-assets.com/a.png">`), "/login": (r) => r.end(login) });
    const job = await explore(await connect(`${s.origin}/`));
    expect(job).toMatchObject({ status: "completed", result: { pages: 2 } });
    const c = await connection();
    expect(c.status).toBe("verified");
    expect(c.status_detail).toContain("needs a sign-in"); expect(c.status_detail).toContain("cdn.tidy-assets.com");
    expect(s.hits).not.toContain("GET /logout"); expect(s.hits).not.toContain("GET /items/delete");
    expect((await t.db.from("application_findings").select("claim,evidence_status").ilike("claim", "%sign in")).data).toEqual([{ claim: "/login asks visitors to sign in", evidence_status: "observed" }]);
  });
  it("refuses private, unresolved and unauthorized addresses before opening a browser", async () => {
    const c = await connect("https://app.northline.com/");
    expect(await explore(c, {}, createExploreHandler({ resolver: async () => ["10.0.0.8"] }))).toMatchObject({ status: "blocked", blocked_code: "destination_not_allowed" });
    expect(await explore(c, {}, createExploreHandler({ resolver: async () => { throw new Error("nx"); } }))).toMatchObject({ status: "blocked", blocked_code: "dns_failed" });
    await t.db.from("project_briefs").update({ authorized_origins: ["https://other.northline.com"] }).eq("project_id", t.projectId);
    expect(await explore(c)).toMatchObject({ status: "blocked", blocked_code: "origin_not_authorized" });
  });
  it("fails plainly when the app is broken", async () => {
    const s = await site({ "/": (r) => { r.statusCode = 404; r.end("<h1>Nope</h1>"); } });
    expect(await explore(await connect(`${s.origin}/`))).toMatchObject({ status: "failed", error: { code: "page_error" } });
  });
});
