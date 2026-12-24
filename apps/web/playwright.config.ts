import { defineConfig } from "@playwright/test";
/** Runs the production build against the local Supabase stack. */
const port = process.env.PORT ?? "3000";
export default defineConfig({
  testDir: "./e2e", timeout: 60_000, workers: 1, reporter: "list", 
  use: { actionTimeout: 20_000, baseURL: `http://localhost:${port}`, viewport: { width: 1440, height: 900 }, trace: "retain-on-failure", launchOptions: { chromiumSandbox: process.getuid?.() !== 0 } },
  webServer: { command: "pnpm start", stdout: "pipe", url: `http://localhost:${port}/api/health`, reuseExistingServer: true, timeout: 60_000 },
});
