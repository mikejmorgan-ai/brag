import { BlockList, isIP } from "node:net";

const v4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.31.196.0", 24], ["192.52.193.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["192.175.48.0", 24], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
  // Cloud metadata endpoints that sit in otherwise public space.
  ["168.63.129.16", 32], ["100.100.100.200", 32],
] as const) v4.addSubnet(net, bits, "ipv4");

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const v6Reserved = new BlockList();
for (const [net, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20], ["2620:4f:8000::", 48],
] as const) v6Reserved.addSubnet(net, bits, "ipv6");

/**
 * True only for globally routable unicast addresses. IPv6 is default-deny: everything outside
 * 2000::/3 is refused, which covers ::1, ::ffff:a.b.c.d, 64:ff9b::/96, fc00::/7, fe80::/10 and ff00::/8.
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !v4.check(address, "ipv4");
  if (family === 6 && !address.includes("%")) return globalV6.check(address, "ipv6") && !v6Reserved.check(address, "ipv6");
  return false;
}
