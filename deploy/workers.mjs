/** Runs the three workers side by side. If one stops, the rest stop too and the host restarts the container. */
import { spawn } from "node:child_process";

/** Provider keys go only to the worker that calls that provider. The browser worker opens strangers' pages and gets none. */
const PROVIDER_KEYS = { ai: ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "XAI_API_KEY", "DEEPSEEK_API_KEY"], browser: [], media: ["ELEVENLABS_API_KEY"] };
const EVERY_KEY = Object.values(PROVIDER_KEYS).flat();
const envFor = (name) => Object.fromEntries(Object.entries(process.env).filter(([k]) => !EVERY_KEY.includes(k) || PROVIDER_KEYS[name].includes(k)));

const children = Object.keys(PROVIDER_KEYS).map((name) =>
  spawn(process.execPath, ["--import", "tsx", "src/main.ts"], { cwd: new URL(`../workers/${name}/`, import.meta.url), stdio: "inherit", env: envFor(name) }));
let stopping = false, code = 0;
const stop = (exit) => { if (stopping) return; stopping = true; code = exit; for (const c of children) c.kill("SIGTERM"); };
for (const c of children) c.once("exit", () => { stop(1); if (children.every((x) => x.exitCode !== null || x.signalCode)) process.exit(code); });
for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => stop(0));
