import http from "node:http";
import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authorizeAction, canNavigate, canRequest, createNetworkPolicy, fixtureOrigin, isPublicAddress, parseApplicationUrl, resolvePublic, startEgressProxy, type ActionPolicy } from "./index.ts";

afterEach(() => vi.unstubAllEnvs());

describe("addresses", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "168.63.129.16", "198.18.0.1",
    "::1", "::", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::a00:1", "fc00::1", "fd00:ec2::254", "fe80::1", "fe80::1%eth0", "ff02::1", "2002:7f00:1::", "2001:db8::1", "2001::1", "nonsense", ""])("refuses %s", (ip) => expect(isPublicAddress(ip)).toBe(false));
  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])("allows %s", (ip) => expect(isPublicAddress(ip)).toBe(true));
});

describe("application URLs", () => {
  it.each(["http://example.com", "https://127.0.0.1", "https://[::1]/", "https://2130706433/", "https://0x7f.1/", "https://localhost", "https://foo.internal", "https://metadata",
    "https://user:pw@app.acme.com", "https://app.acme.com:8443", "file:///etc/passwd", "javascript:alert(1)", "https://svc.local.", "notaurl"])("refuses %s", (u) => expect(() => parseApplicationUrl(u, null)).toThrow());
  it("accepts a public https origin", () => expect(parseApplicationUrl("https://app.acme.com/x", null).origin).toBe("https://app.acme.com"));
  it("one private answer among public ones rejects the host", async () => {
    await expect(resolvePublic("x.acme.com", async () => ["8.8.8.8", "10.0.0.1"])).rejects.toMatchObject({ code: "destination_not_allowed" });
    await expect(resolvePublic("x.acme.com", async () => { throw new Error(); })).rejects.toMatchObject({ code: "dns_failed" });
  });
  it("the fixture exception never applies in production or beyond loopback", () => {
    expect(fixtureOrigin({ BRAG_FIXTURE_ORIGIN: "http://127.0.0.1:4600", NODE_ENV: "test" })).toBe("http://127.0.0.1:4600");
    expect(fixtureOrigin({ BRAG_FIXTURE_ORIGIN: "http://127.0.0.1:4600", NODE_ENV: "production" })).toBeNull();
    expect(fixtureOrigin({ BRAG_FIXTURE_ORIGIN: "http://10.0.0.1:80", NODE_ENV: "test" })).toBeNull();
  });
});

describe("network policy", () => {
  const p = createNetworkPolicy({ allowedOrigins: ["https://app.acme.com"], dependencyOrigins: ["https://cdn.acme.net"] }, null);
  it("dependencies load but can't be navigated to", () => {
    expect(canRequest(p, "https://cdn.acme.net/a.js")).toBe(true); expect(canNavigate(p, "https://cdn.acme.net/")).toBe(false);
    expect(canRequest(p, "wss://app.acme.com/ws")).toBe(true);
    for (const u of ["https://app.acme.com.evil.com/", "https://evil.com", "data:text/html,x", "about:blank"]) expect(canNavigate(p, u)).toBe(false);
  });
});

const connect = (proxy: string, target: string) => new Promise<number>((ok, fail) => {
  const u = new URL(proxy);
  const s = net.connect(Number(u.port), u.hostname, () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
  s.once("data", (d) => { ok(Number(d.toString().split(" ")[1])); s.destroy(); }); s.once("error", fail);
});
describe("egress proxy", () => {
  it("refuses unlisted hosts, private answers, odd ports and raw IPs", async () => {
    const policy = createNetworkPolicy({ allowedOrigins: ["https://app.acme.com"], dependencyOrigins: [] }, null);
    const proxy = await startEgressProxy(policy, async () => ["169.254.169.254"]);
    for (const t of ["evil.com:443", "app.acme.com:443", "app.acme.com:22", "169.254.169.254:80", "127.0.0.1:443", "[::1]:443"]) expect(await connect(proxy.url, t)).toBe(403);
    expect(proxy.denied).toHaveLength(6);
    await proxy.close();
  });
  it("relays the fixture origin and nothing else over plain http", async () => {
    const app = http.createServer((_, r) => r.end("hi")); await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
    const o = `http://127.0.0.1:${(app.address() as net.AddressInfo).port}`;
    vi.stubEnv("BRAG_FIXTURE_ORIGIN", o);
    const proxy = await startEgressProxy(createNetworkPolicy({ allowedOrigins: [o], dependencyOrigins: [] }));
    const via = (url: string) => new Promise<number>((ok) => http.get({ host: "127.0.0.1", port: new URL(proxy.url).port, path: url }, (r) => { r.resume(); ok(r.statusCode!); }));
    expect(await via(`${o}/`)).toBe(200); expect(await via("http://169.254.169.254/latest/meta-data")).toBe(403);
    await proxy.close(); app.close();
  });
});

describe("action policy", () => {
  const o = "https://app.acme.com";
  const base: ActionPolicy = { mode: "scene", allowedOrigins: [o], allowedMutations: [{ label: "Add contact", origin: o, reset: "Delete it" }] };
  const click = (name: string) => ({ kind: "click", target: { by: "role", role: "button", name, exact: true } }) as const;
  const facts = { accessibleName: "Go", isSubmit: false, isPassword: false, isFileInput: false };
  it("needs explicit authorization for anything that may change data", () => {
    expect(authorizeAction(click("Contacts"), base, o)).toEqual({ allowed: true, mutation: false });
    expect(authorizeAction(click("Add contact"), base, o)).toEqual({ allowed: true, mutation: true });
    expect(authorizeAction(click("Delete all contacts"), base, o)).toMatchObject({ allowed: false, reason: "mutation_not_authorized" });
    expect(authorizeAction(click("Add contact"), { ...base, mode: "explore" }, o)).toMatchObject({ reason: "explore_read_only" });
  });
  it("judges the real element, not only the planned label", () => {
    expect(authorizeAction(click("Contacts"), base, o, { ...facts, accessibleName: "Delete account" })).toMatchObject({ reason: "mutation_not_authorized" });
    expect(authorizeAction(click("Go"), base, o, { ...facts, isSubmit: true })).toMatchObject({ reason: "mutation_not_authorized" });
    expect(authorizeAction({ kind: "fill", target: { by: "label", text: "x", exact: true }, value: "y" }, base, o, { ...facts, isPassword: true })).toMatchObject({ reason: "credentials" });
  });
  it("refuses other origins", () => expect(authorizeAction({ kind: "navigate", url: "https://evil.com/" }, base, o)).toMatchObject({ reason: "origin" }));
});
