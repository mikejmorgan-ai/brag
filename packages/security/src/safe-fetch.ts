import https from "node:https";
import type { LookupFunction } from "node:net";
import { isIP } from "node:net";
import { DestinationError, parseApplicationUrl, resolvePublic, systemResolver, type Resolver } from "./destination.ts";

export interface PublicResponse { url: string; status: number; type: string; body: Uint8Array }
export interface FetchPublicOptions { maxBytes?: number; timeoutMs?: number; resolve?: Resolver }

/**
 * One server-side GET of a public https page. Every hop is checked like a browser destination:
 * the hostname is resolved here, every answer must be public, and the socket is pinned to it.
 */
export async function fetchPublic(input: string, o: FetchPublicOptions = {}): Promise<PublicResponse> {
  const { maxBytes = 1_000_000, timeoutMs = 6000, resolve = systemResolver } = o;
  const signal = AbortSignal.timeout(timeoutMs);
  let url = parseApplicationUrl(input, null);
  for (let hop = 0; hop < 5; hop++) {
    const [address] = await resolvePublic(url.hostname, resolve);
    const family = isIP(address!);
    const lookup: LookupFunction = (_host, opts, cb) => (opts.all ? cb(null, [{ address: address!, family }]) : cb(null, address!, family));
    const res = await get(url, lookup, maxBytes, signal);
    if (res.location && res.status >= 300 && res.status < 400) { url = parseApplicationUrl(new URL(res.location, url).href, null); continue; }
    return { url: url.href, status: res.status, type: res.type, body: res.body };
  }
  throw new DestinationError("destination_not_allowed", "That address redirects too many times.");
}

function get(url: URL, lookup: LookupFunction, maxBytes: number, signal: AbortSignal) {
  return new Promise<{ status: number; type: string; location: string | undefined; body: Uint8Array }>((done, fail) => {
    const req = https.get(url, { lookup, signal, agent: false, headers: { "user-agent": "Brag/1.0 (brand suggestions)", accept: "*/*", "accept-encoding": "identity" } }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > maxBytes) req.destroy(new Error("response too large"));
        else chunks.push(c);
      });
      res.on("end", () => done({ status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), location: res.headers.location, body: Buffer.concat(chunks) }));
      res.on("error", fail);
    });
    req.on("error", fail);
  });
}
