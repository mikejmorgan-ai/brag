// Writes ignored env files for the LOCAL Supabase stack only. Values are never printed.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const out = execFileSync("npx", ["supabase", "status", "-o", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const v = Object.fromEntries([...out.matchAll(/^(\w+)="?([^"\n]*)"?$/gm)].map((m) => [m[1], m[2]]));
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(v.API_URL ?? "")) throw new Error("Local Supabase isn't running. Run: pnpm db:start");
const opt = { mode: 0o600 };
writeFileSync("apps/web/.env.local", `NEXT_PUBLIC_SUPABASE_URL=${v.API_URL}\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${v.PUBLISHABLE_KEY}\nNEXT_PUBLIC_SITE_URL=http://localhost:3000\n`, opt);
writeFileSync(".env", `SUPABASE_URL=${v.API_URL}\nSUPABASE_SECRET_KEY=${v.SECRET_KEY}\nSUPABASE_PUBLISHABLE_KEY=${v.PUBLISHABLE_KEY}\n${
  // Chromium can't sandbox itself as root. Workers run as a normal user everywhere else.
  process.getuid?.() === 0 ? "BRAG_CHROMIUM_SANDBOX=off\n" : ""}`, opt);
console.log("Wrote apps/web/.env.local and .env for the local stack.");
