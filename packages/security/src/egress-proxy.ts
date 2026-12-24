import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { fixtureOrigin, resolvePublic, systemResolver, type Resolver } from "./destination.ts";
import { canRequest, type NetworkPolicy } from "./network-policy.ts";

export interface EgressProxy {
  url: string;
  denied: readonly { target: string; reason: string }[];
  close(): Promise<void>;
}

/**
 * The network-layer boundary for one browser session. Chromium sends every request here, including
 * redirects, popups, workers and WebSockets. The proxy checks the host against the policy, resolves
 * DNS itself, and connects to the address it checked, so a later DNS change can't redirect the browser.
 */
export async function startEgressProxy(policy: NetworkPolicy, resolve: Resolver = systemResolver): Promise<EgressProxy> {
  const denied: { target: string; reason: string }[] = [];
  const sockets = new Set<net.Socket>();
  const fixture = fixtureOrigin();
  const deny = (target: string, reason: string) => { if (denied.length < 200) denied.push({ target, reason }); };

  const pick = async (origin: string, hostname: string): Promise<string> => {
    if (!canRequest(policy, origin)) throw new Error("origin not authorized");
    if (fixture && origin === fixture) return "127.0.0.1";
    return (await resolvePublic(hostname, resolve))[0]!;
  };

  const server = http.createServer(async (req, res) => {
    // Plain HTTP exists only for the local fixture app.
    try {
      const url = new URL(req.url ?? "");
      if (!fixture || url.origin !== fixture) throw new Error("plain http is not allowed");
      const host = await pick(url.origin, url.hostname);
      const headers = { ...req.headers };
      delete headers["proxy-connection"];
      const upstream = http.request({ host, port: Number(url.port || 80), method: req.method, path: url.pathname + url.search, headers }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      upstream.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      res.on("close", () => upstream.destroy());
      req.pipe(upstream);
    } catch (e) {
      deny(String(req.url).split("?")[0]!, (e as Error).message);
      res.writeHead(403).end();
    }
  });

  server.on("connect", async (req, client: net.Socket, head: Buffer) => {
    client.on("error", () => client.destroy());
    const target = req.url ?? "";
    try {
      const url = new URL(`https://${target}`);
      // CONNECT is TLS on 443, except a WebSocket to the fixture.
      const isFixture = fixture !== null && `http://${target}` === fixture;
      if (!isFixture && url.port !== "") throw new Error("only port 443 is allowed");
      const host = await pick(isFixture ? fixture : url.origin, url.hostname);
      const upstream = net.connect({ host, port: isFixture ? Number(new URL(fixture).port) : 443 });
      sockets.add(upstream);
      upstream.on("connect", () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        upstream.pipe(client).pipe(upstream);
      });
      upstream.on("error", () => client.destroy());
      upstream.on("close", () => { sockets.delete(upstream); client.destroy(); });
      client.on("close", () => upstream.destroy());
    } catch (e) {
      deny(target, (e as Error).message);
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    }
  });
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });

  await new Promise<void>((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", ok); });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    denied,
    close: () => new Promise((ok) => { for (const s of sockets) s.destroy(); server.close(() => ok()); }),
  };
}
