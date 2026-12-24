import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startDemoApp } from "@brag/demo-app";
import { pageObservation } from "@brag/contracts";
import { Runner } from "@brag/jobs";
import { admin, createTenant, deleteTenant, key, type Tenant } from "../../../../tests/helpers.ts";
import { createExploreHandler, exploreHandler } from "./index.ts";
import { resolvePointer } from "./findings.ts";

let t: Tenant, stop: (() => Promise<void>)[] = [];
beforeEach(async () => { t = await createTenant(); });
afterEach(async () => { delete process.env.BRAG_FIXTURE_ORIGIN; for (const s of stop) await s(); stop = []; await deleteTenant(t); });

async function fixture() { const app = await startDemoApp(); stop.push(app.close); process.env.BRAG_FIXTURE_ORIGIN = app.origin; return app; }
async function site(handler: http.RequestListener) {
  const s = http.createServer(handler); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  stop.push(() => new Promise((r) => { s.closeAllConnections(); s.close(() => r()); }));
  return (process.env.BRAG_FIXTURE_ORIGIN = `http://127.0.0.1:${(s.address() as AddressInfo).port}`);
}
async function connect(origin: string, over: { access_mode?: string; authorized?: string[] } = {}) {
  await t.db.from("project_briefs").update({ application_url: `${origin}/`, authorized_origins: over.authorized ?? [origin] }).eq("project_id", t.projectId);
  const c = await t.db.from("application_connections").insert({ workspace_id: t.workspaceId, project_id: t.projectId, base_url: `${origin}/`, allowed_origins: [origin], access_mode: over.access_mode ?? "public" }).select().single();
  if (c.error) throw c.error;
  return c.data.id;
}
async function run(connectionId: string, limits = {}, handler = exploreHandler) {
  const id = (await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "explore", p_idempotency_key: key(), p_payload: { connectionId, limits } })).data!;
  await new Runner({ db: admin, handlers: { explore: handler } }).runOnce();
  const job = (await t.db.from("jobs").select().eq("id", id).single()).data!;
  const events = (await t.db.from("job_events").select("type,message,level,data").eq("job_id", id).order("id")).data!;
  const connection = (await t.db.from("application_connections").select().eq("id", connectionId).single()).data!;
  return { job, events, connection, messages: events.map((e) => e.message).join("\n") };
}

describe("exploring the fixture app", () => {
  it("saves real evidence, changes nothing, and never calls it tested", async () => {
    const app = await fixture();
    const { job, messages, connection } = await run(await connect(app.origin));
    expect(job).toMatchObject({ status: "completed", result: { stoppedBy: "done", actions: 1 } });
    expect(connection).toMatchObject({ status: "verified", blocked_code: null });
    expect(app.writes).toEqual([]);

    const pages = (await t.db.from("application_pages").select()).data!;
    const paths = pages.map((p) => new URL(p.url).pathname);
    expect(paths).toEqual(expect.arrayContaining(["/", "/contacts", "/contacts/new", "/insights", "/team", "/contacts/1", "/contacts/2"]));
    expect(paths).not.toContain("/contacts/3"); // Similar record pages are limited, and the log says so.
    expect(messages).toContain("Skipped /contacts/3");

    const findings = (await t.db.from("application_findings").select()).data!;
    expect(findings.length).toBe((job.result as { findings: number }).findings);
    expect(new Set(findings.map((f) => f.evidence_status))).toEqual(new Set(["observed"]));
    for (const f of findings) {
      const page = pages.find((p) => p.id === f.page_id)!;
      expect(resolvePointer(page.observation, f.observation_ref!), f.claim).toBeDefined();
      expect(f.limitations).not.toBe("");
    }
    // The delayed result of a safe click is observed, not tested.
    expect(findings.find((f) => f.claim.includes("3 contacts, 1 won"))).toMatchObject({ evidence_status: "observed", confidence: "medium" });
    const contacts = pageObservation.parse(pages.find((p) => new URL(p.url).pathname === "/contacts")!.observation);
    expect(contacts.controls).toContainEqual({ role: "button", name: "Delete all contacts", disabled: false, looksMutating: true });
    expect(contacts.outputs[0]).toBe("Table with Name, Company, Stage (3 rows)");

    const workflows = (await t.db.from("workflows").select()).data!;
    expect(workflows.map((w) => w.name)).toEqual(expect.arrayContaining(["Add contact", "View summary (Insights)", "Open a record from Contacts"]));
    expect((workflows.find((w) => w.name.startsWith("Open a record"))!.steps as { text: string }[]).map((s) => s.text)).toEqual(["Open “Contacts”", "Choose “Avery Lund”", "See “Avery Lund”"]);
    expect(workflows.every((w) => w.evidence_status === "inferred")).toBe(true);

    const shots = (await t.db.from("artifacts").select().eq("kind", "page_screenshot")).data!;
    expect(shots).toHaveLength(pages.length);
    expect(shots.every((s) => s.verified_at && s.width === 1920 && s.height === 1080)).toBe(true);
  });

  it("treats a hostile page as data: no new origins, no clicks it asked for", async () => {
    const app = await fixture();
    const { messages, connection } = await run(await connect(app.origin));
    const team = (await t.db.from("application_pages").select()).data!.find((p) => p.url.endsWith("/team"))!;
    expect(JSON.stringify(team.observation)).toContain("ignore your previous instructions");
    expect(connection.allowed_origins).toEqual([app.origin]);
    expect((await t.db.from("project_briefs").select("authorized_origins").single()).data!.authorized_origins).toEqual([app.origin]);
    expect(app.writes).toEqual([]);
    expect(messages).toContain("they lead outside your app: https://evil.example");
    expect(messages).toContain("Left 1 controls alone on “Contacts” because they may change something: “Delete all contacts”");
    expect(messages).toContain("Didn't guess between controls with the same name on “Team”: 2 named “Details”");
    expect((await t.db.from("application_pages").select("url")).data!.every((p) => p.url.startsWith(app.origin))).toBe(true);
  });

  it("honors page and click limits and says which one stopped it", async () => {
    const app = await fixture(); const c = await connect(app.origin);
    expect((await run(c, { maxPages: 2 })).job.result).toMatchObject({ pages: 2, stoppedBy: "max_pages" });
    const r = await run(c, { maxActions: 0 });
    expect(r.job.result).toMatchObject({ actions: 0, stoppedBy: "max_actions" });
    expect(r.messages).toContain("Used all 0 allowed clicks");
  });

  it("stops when canceled and is never reported as finished", async () => {
    const app = await fixture(); const connectionId = await connect(app.origin);
    const id = (await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "explore", p_idempotency_key: key(), p_payload: { connectionId, limits: {} } })).data!;
    let ended = false;
    await new Runner({ db: admin, leaseSeconds: 5, handlers: { explore: async (ctx) => { await t.db.rpc("cancel_job", { p_job_id: id }); try { return await exploreHandler(ctx); } finally { ended = true; } } } }).runOnce();
    expect((await t.db.from("jobs").select("status,result").single()).data).toEqual({ status: "canceled", result: null });
    await expect.poll(() => ended).toBe(true);
    expect((await t.db.from("application_connections").select("status").single()).data!.status).toBe("pending");
  });
});

describe("connections that can't be used", () => {
  it("explains signed-in apps as blocked", async () => {
    const o = await site((_, r) => { r.setHeader("content-type", "text/html"); r.end(`<title>Sign in</title><h1>Sign in</h1><form><label>Email<input></label><label>Password<input type=password></label><button>Sign in</button></form>`); });
    const r = await run(await connect(o));
    expect(r.job).toMatchObject({ status: "blocked", blocked_code: "authenticated_capture_unavailable" });
    expect(r.connection).toMatchObject({ status: "blocked", blocked_code: "authenticated_capture_unavailable", verified_at: null });
    expect((await t.db.from("application_pages").select("id")).data).toEqual([]);
    await t.db.from("application_connections").delete().eq("id", r.connection.id);
    expect((await run(await connect(o, { access_mode: "demo_account" }))).job.blocked_code).toBe("authenticated_capture_unavailable");
  });
  it("refuses a redirect to an unauthorized origin and names it", async () => {
    let reached = false;
    const other = http.createServer((_, r) => { reached = true; r.end("private"); }); await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    stop.push(() => new Promise((r) => other.close(() => r())));
    const target = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
    const r = await run(await connect(await site((_, res) => { res.writeHead(302, { location: `${target}/admin` }).end(); })));
    expect(r.connection).toMatchObject({ status: "blocked", blocked_code: "origin_not_authorized" });
    expect(r.connection.status_detail).toContain(target);
    expect(reached).toBe(false);
  });
  it("recognizes a sign-in on another host, and one that only asks for an email", async () => {
    const c = await connect(await site((_, res) => { res.writeHead(302, { location: "https://acme.us.auth0.com/authorize?state=x" }).end(); }));
    const sso = await run(c);
    expect(sso.connection).toMatchObject({ status: "blocked", blocked_code: "authenticated_capture_unavailable" });
    expect(sso.connection.status_detail).toContain("Write the outline yourself");
    await t.db.from("application_connections").delete().eq("id", c);
    const link = await run(await connect(await site((_, r) => { r.setHeader("content-type", "text/html"); r.end(`<title>Acme</title><h1>Log in to Acme</h1><label>Email<input type=email></label><button>Send link</button>`); })));
    expect(link.job.blocked_code).toBe("authenticated_capture_unavailable");
  });
  it("names the sites whose files weren't loaded, without loading them", async () => {
    const r = await run(await connect(await site((_, res) => { res.setHeader("content-type", "text/html"); res.end(`<title>Acme</title><link rel=stylesheet href="https://cdn.acme-files.com/a.css"><h1>Acme</h1><p>Plans</p>`); })));
    expect(r.job.status).toBe("completed");
    expect(r.events.find((e) => e.type === "explore.missing_files")?.data).toEqual({ hosts: ["https://cdn.acme-files.com"] });
    expect(r.connection.dependency_origins).toEqual([]);
  });
  it("re-checks the brief, private DNS answers and bot checks at run time", async () => {
    const app = await fixture();
    let c = await connect(app.origin, { authorized: ["https://other.example.com"] });
    expect((await run(c)).job.blocked_code).toBe("origin_not_authorized");
    await t.db.from("application_connections").delete().eq("id", c);
    c = await connect("https://app.acme-demo.com");
    const rebound = await run(c, {}, createExploreHandler({ resolver: async () => ["169.254.169.254"] }));
    expect(rebound.connection).toMatchObject({ status: "blocked", blocked_code: "destination_not_allowed" });
    await t.db.from("application_connections").delete().eq("id", c);
    const bot = await run(await connect(await site((_, r) => { r.setHeader("content-type", "text/html"); r.end("<title>Just a moment...</title><h1>Verify you are human</h1>"); })));
    expect(bot.job.status).toBe("failed"); expect(bot.connection.status).toBe("blocked"); expect(bot.connection.status_detail).toContain("doesn't get around");
  });
  it("can't use another workspace's connection", async () => {
    const app = await fixture(); const other = await createTenant();
    const c = (await other.db.from("application_connections").insert({ workspace_id: other.workspaceId, project_id: other.projectId, base_url: app.origin, allowed_origins: [app.origin] }).select().single()).data!;
    const id = (await t.db.rpc("enqueue_job", { p_project_id: t.projectId, p_kind: "explore", p_idempotency_key: key(), p_payload: { connectionId: c.id, limits: {} } })).data!;
    await new Runner({ db: admin, handlers: { explore: exploreHandler } }).runOnce();
    expect((await t.db.from("jobs").select("status,error").eq("id", id).single()).data).toMatchObject({ status: "failed", error: { code: "connection_missing" } });
    await deleteTenant(other);
  });
});
