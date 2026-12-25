// Builds the public copy of Harbor for Vercel (Build Output API): one Node function that answers every path.
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const out = ".vercel/output", fn = `${out}/functions/index.func`;
mkdirSync(fn, { recursive: true });
execSync(`npx --yes esbuild@0.28.2 hosted.ts --bundle --platform=node --format=esm --outfile=${fn}/index.mjs`, { stdio: "inherit" });
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs" }));
writeFileSync(`${out}/config.json`, JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/index" }] }));
