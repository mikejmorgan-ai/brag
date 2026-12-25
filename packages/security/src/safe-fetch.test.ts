import { describe, expect, it } from "vitest";
import { fetchPublic } from "./safe-fetch.ts";

describe("fetchPublic", () => {
  it.each(["http://example.org", "https://127.0.0.1", "https://localhost", "https://example.org:8443", "https://user:pw@example.org"])(
    "refuses %s before connecting", async (url) => {
      await expect(fetchPublic(url, { resolve: async () => ["93.184.216.34"] })).rejects.toThrow();
    });
  it("refuses a public name that resolves to a private address", async () => {
    await expect(fetchPublic("https://rebind.example.org", { resolve: async () => ["169.254.169.254"] })).rejects.toThrow(/private or reserved/);
  });
});
