import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";
if (existsSync(".env")) process.loadEnvFile(".env");
export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "workers/**/*.test.ts", "tests/**/*.test.ts", "apps/web/src/**/*.test.ts"],
    testTimeout: 60_000, hookTimeout: 60_000, fileParallelism: false,
  },
  resolve: { alias: { "@": new URL("./apps/web/src", import.meta.url).pathname, "server-only": new URL("./tests/empty.ts", import.meta.url).pathname } },
});
