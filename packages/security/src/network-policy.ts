import { fixtureOrigin, parseApplicationUrl } from "./destination.ts";

export interface NetworkPolicy {
  /** Origins the browser may navigate to. */
  allowedOrigins: readonly string[];
  /** Extra origins pages may load subresources from. Never navigable. */
  dependencyOrigins: readonly string[];
}

export function createNetworkPolicy(input: NetworkPolicy, fixture = fixtureOrigin()): NetworkPolicy {
  const clean = (list: readonly string[]) => [...new Set(list.map((o) => parseApplicationUrl(o, fixture).origin))];
  return { allowedOrigins: clean(input.allowedOrigins), dependencyOrigins: clean(input.dependencyOrigins) };
}

const originOf = (url: string) => { try { return new URL(url).origin; } catch { return null; } };

export function canNavigate(policy: NetworkPolicy, url: string): boolean {
  const o = originOf(url);
  return o !== null && o !== "null" && policy.allowedOrigins.includes(o);
}

export function canRequest(policy: NetworkPolicy, url: string): boolean {
  if (/^(data|blob):/.test(url)) return true;
  // WebSocket origins are compared to their http(s) equivalents.
  const o = originOf(url.replace(/^ws(s?):/, "http$1:"));
  return o !== null && (policy.allowedOrigins.includes(o) || policy.dependencyOrigins.includes(o));
}
