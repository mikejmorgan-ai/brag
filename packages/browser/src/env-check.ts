import { readdirSync, readFileSync } from "node:fs";
import { openSession } from "./session.ts";

export interface BrowserEnvReport {
  /** Chromium processes whose environment could be read. None means nothing was proved. */
  processes: number;
  /** Names of every variable those processes hold. */
  names: string[];
  /** Names of this process's secret variables whose value one of them holds. Values are never reported. */
  leaked: string[];
}

const SECRET_NAME = /KEY|SECRET|TOKEN|PASSWORD|SUPABASE|DATABASE/i;

/** Every process started under this one, with the environment it was given (Linux only). */
function descendants(): { command: string; env: string[] }[] {
  const all = readdirSync("/proc").filter((d) => /^\d+$/.test(d)).flatMap((pid) => {
    try {
      const parent = Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1]);
      return [{ pid: Number(pid), parent, command: readFileSync(`/proc/${pid}/cmdline`, "utf8"), env: readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").filter(Boolean) }];
    } catch { return []; } // It exited, or isn't ours to read.
  });
  const mine = new Set([process.pid]);
  for (let grew = true; grew; ) { grew = false; for (const p of all) if (mine.has(p.parent) && !mine.has(p.pid)) { mine.add(p.pid); grew = true; } }
  return all.filter((p) => p.pid !== process.pid && mine.has(p.pid));
}

/** Starts Chromium the way jobs do and reads what it was actually given, inside the running worker. Opens no page. */
export async function checkBrowserEnv(env: Record<string, string | undefined> = process.env): Promise<BrowserEnvReport> {
  const session = await openSession({ policy: { allowedOrigins: ["https://example.com"], dependencyOrigins: [] }, allowWrites: () => false });
  try {
    const chrome = descendants().filter((p) => /chrom|headless_shell/.test(p.command) && p.env.length);
    const held = chrome.flatMap((p) => p.env);
    // Chromium rewrites parts of this memory for its process titles, so only well-formed variables are named.
    const named = held.flatMap((e) => /^([A-Z_][A-Z0-9_]*)=/.exec(e)?.[1] ?? []);
    const secrets = Object.entries(env).filter(([k, v]) => SECRET_NAME.test(k) && (v?.length ?? 0) >= 8);
    return {
      processes: chrome.length,
      names: [...new Set(named)].sort(),
      leaked: secrets.filter(([, v]) => held.some((e) => e.includes(v!))).map(([k]) => k).sort(),
    };
  } finally { await session.close(); }
}
