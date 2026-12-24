/** Runs the three workers side by side. If one stops, the rest stop too and the host restarts the container. */
import { spawn } from "node:child_process";

const children = ["ai", "browser", "media"].map((name) =>
  spawn(process.execPath, ["--import", "tsx", "src/main.ts"], { cwd: new URL(`../workers/${name}/`, import.meta.url), stdio: "inherit" }));
let stopping = false, code = 0;
const stop = (exit) => { if (stopping) return; stopping = true; code = exit; for (const c of children) c.kill("SIGTERM"); };
for (const c of children) c.once("exit", () => { stop(1); if (children.every((x) => x.exitCode !== null || x.signalCode)) process.exit(code); });
for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => stop(0));
