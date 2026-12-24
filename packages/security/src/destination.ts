import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { BlockedCode } from "@brag/contracts";
import { isPublicAddress } from "./address.ts";

export class DestinationError extends Error {
  readonly code: Extract<BlockedCode, "destination_not_allowed" | "origin_not_authorized" | "dns_failed">;
  constructor(code: DestinationError["code"], message: string) {
    super(message);
    this.name = "DestinationError";
    this.code = code;
  }
}

export type Resolver = (hostname: string) => Promise<string[]>;
export const systemResolver: Resolver = async (hostname) =>
  (await lookup(hostname, { all: true, verbatim: true })).map((r) => r.address);

/**
 * Local fixture app only. Returns the single loopback origin allowed in development and tests,
 * and always null in production, whatever the environment says.
 */
export function fixtureOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const value = env.BRAG_FIXTURE_ORIGIN;
  if (!value || env.NODE_ENV === "production") return null;
  const url = new URL(value);
  return url.protocol === "http:" && url.hostname === "127.0.0.1" && url.origin === value ? value : null;
}

/** Syntax and scheme checks. Does not touch the network. */
export function parseApplicationUrl(input: string, fixture = fixtureOrigin()): URL {
  let url: URL;
  try { url = new URL(input); } catch { throw new DestinationError("destination_not_allowed", "Enter a full address, such as https://app.example.com."); }
  if (url.username || url.password) throw new DestinationError("destination_not_allowed", "Remove the username and password from the address.");
  if (fixture && url.origin === fixture) return url;
  if (url.protocol !== "https:") throw new DestinationError("destination_not_allowed", "Only https:// addresses are supported.");
  if (url.port) throw new DestinationError("destination_not_allowed", "Custom ports aren't supported.");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(host)) throw new DestinationError("destination_not_allowed", "Use a hostname instead of an IP address.");
  if (!host.includes(".") || /\.(local|localhost|internal|intranet|lan|home|corp|test|invalid|example|onion|arpa)$/i.test(host))
    throw new DestinationError("destination_not_allowed", "That hostname isn't on the public internet.");
  return url;
}

/** Every resolved address must be public; one private answer rejects the host (DNS rebinding). */
export async function resolvePublic(hostname: string, resolve: Resolver = systemResolver): Promise<string[]> {
  let addresses: string[];
  try { addresses = await resolve(hostname); } catch { throw new DestinationError("dns_failed", `${hostname} couldn't be resolved.`); }
  if (addresses.length === 0) throw new DestinationError("dns_failed", `${hostname} couldn't be resolved.`);
  if (!addresses.every(isPublicAddress))
    throw new DestinationError("destination_not_allowed", `${hostname} resolves to a private or reserved address.`);
  return addresses;
}
