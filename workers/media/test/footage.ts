/**
 * Real footage for tests: a person-like walk through the FIXTURE demo app, captured from Chromium frame by frame
 * with the browser's own timestamps, then normalized the way an uploaded recording is: 1920x1080, H.264, 30 fps.
 */
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { startDemoApp } from "@brag/demo-app";
import { sceneSpec, type FocusRegion, type SceneSpec } from "@brag/contracts";
import { probe } from "../src/media/probe.ts";
import { QUIET, run } from "../src/media/run.ts";

const CACHE = join(import.meta.dirname, "../.tmp/footage-6");
type Walk = (p: Page, go: (selector: string, click?: boolean) => Promise<void>) => Promise<void>;
interface Take { id: string; path: string; /** The walk lingers on its last screen until this long has really passed. */ minMs: number; walk: Walk; spec: Partial<SceneSpec>; focus: Omit<FocusRegion, "highlight">[] & { highlight?: boolean }[] }
const wait = (p: Page, ms: number) => p.waitForTimeout(ms);

/** One story from start to visible result. Each narration only claims what its footage shows. */
export const TAKES: Take[] = [
  { id: "dashboard", path: "/", minMs: 15200, spec: { title: "Start with the numbers", steps: ["Open the dashboard"], onScreenText: ["Your pipeline at a glance"],
    narration: "Harbor shows you every contact and where each deal stands. The dashboard counts your contacts, the deals you have won, and the ones still in progress." },
    focus: [{ startMs: 3400, endMs: 13_000, x: 0.12, y: 0.03, width: 0.67, height: 0.22 }],
    walk: async (p, go) => { await wait(p, 3400); await go(".card:nth-child(1)"); await wait(p, 2400); await go(".card:nth-child(2)"); await wait(p, 2300); await go(".card:nth-child(3)"); await wait(p, 4300); } },
  { id: "contacts", path: "/", minMs: 14500, spec: { title: "Open your contacts", steps: ["Choose Contacts", "Open Priya Nand"], onScreenText: ["Every contact in one list"],
    narration: "Open Contacts to see everyone in one list, with their company and current stage. Choose a name, like Priya Nand, to see the details behind the deal." },
    focus: [{ startMs: 2400, endMs: 8200, x: 0.13, y: 0.03, width: 0.66, height: 0.32 }, { startMs: 10_800, endMs: 15_000, x: 0.13, y: 0.02, width: 0.4, height: 0.26 }],
    walk: async (p, go) => { await wait(p, 900); await go("nav a[href='/contacts']", true); await wait(p, 2600); await go("tr:nth-child(2) td:nth-child(3)"); await wait(p, 2200); await go("tbody tr:nth-child(3) a"); await wait(p, 1300); await go("tbody tr:nth-child(3) a", true); await wait(p, 4200); } },
  { id: "add", path: "/contacts", minMs: 17900, spec: { title: "Add a new contact", steps: ["Choose New contact", "Fill in the form", "Choose Add contact"], onScreenText: ["Three fields, one click"], claimsOutcome: true,
    narration: "Adding someone takes a few seconds. Choose New contact, type a name and a company, and pick the stage. Then choose Add contact, and Harbor confirms that the contact was added." },
    focus: [{ startMs: 2600, endMs: 18_000, x: 0.13, y: 0.02, width: 0.36, height: 0.4 }],
    walk: async (p, go) => {
      await wait(p, 700); await go("nav a[href='/contacts/new']", true); await wait(p, 1900);
      await go("#n", true); await p.keyboard.type("Jordan Vale", { delay: 110 }); await wait(p, 500);
      await go("#c", true); await p.keyboard.type("Brightwater Studio", { delay: 95 }); await wait(p, 500);
      await go("#s"); await p.locator("#s").selectOption("Proposal"); await wait(p, 1300); await go("main button", true); await wait(p, 4600);
    } },
  { id: "result", path: "/contacts", minMs: 9600, spec: { title: "See it in the list", steps: ["Go back to Contacts"], onScreenText: ["Saved with its stage"],
    narration: "Back in the list, Jordan Vale from Brightwater Studio is there, already marked as a proposal." },
    focus: [{ startMs: 1500, endMs: 9000, x: 0.13, y: 0.2, width: 0.66, height: 0.2, highlight: true }],
    walk: async (p, go) => { await wait(p, 1400); await go("tbody tr:nth-child(4) td:nth-child(1)"); await wait(p, 2400); await go("tbody tr:nth-child(4) td:nth-child(3)"); await wait(p, 4300); } },
  { id: "insights", path: "/contacts", minMs: 16900, spec: { title: "Get the summary", steps: ["Choose Insights", "Choose View summary"], onScreenText: ["One click, no spreadsheet"], claimsOutcome: true,
    narration: "When you need the short version, open Insights and choose View summary. Harbor reads the current list and tells you how many contacts you have, and how many you have won." },
    focus: [{ startMs: 2600, endMs: 20_000, x: 0.13, y: 0.02, width: 0.4, height: 0.32 }],
    walk: async (p, go) => { await wait(p, 900); await go("nav a[href='/insights']", true); await wait(p, 4200); await go("#g", true); await wait(p, 2600); await go("[role=status]"); await wait(p, 5600); } },
];

/** Chromium draws no pointer when it is driven by a script, so the test page draws one where the mouse really is. */
const POINTER = `addEventListener('DOMContentLoaded',()=>{const d=document.createElement('div');d.style.cssText='position:fixed;z-index:9999;pointer-events:none;left:0;top:0';
d.innerHTML='<svg width="26" height="36" viewBox="0 0 26 40"><path d="M1 1v32l8-7 5 12 6-2.500-5-12h10z" fill="#111" stroke="#fff" stroke-width="2"/></svg>';document.body.append(d);
const at=JSON.parse(sessionStorage.at||'[1200,700]');const put=(x,y)=>{d.style.transform='translate('+x+'px,'+y+'px)';sessionStorage.at=JSON.stringify([x,y])};put(...at);addEventListener('mousemove',e=>put(e.clientX,e.clientY),true)})`;

export async function footage(): Promise<Record<string, string>> {
  const files = Object.fromEntries(TAKES.map((t) => [t.id, join(CACHE, `${t.id}.mp4`)]));
  if (Object.values(files).every((f) => existsSync(f))) return files;
  await mkdir(CACHE, { recursive: true });
  const app = await startDemoApp(), browser = await chromium.launch({ chromiumSandbox: process.env.BRAG_CHROMIUM_SANDBOX !== "off" });
  const signal = AbortSignal.timeout(240_000);
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.addInitScript(POINTER);
    let mouse = { x: 1200, y: 700 };
    const go = async (selector: string, click = false) => {
      const b = (await page.locator(selector).first().boundingBox())!;
      const to = { x: b.x + Math.min(b.width / 2, 120), y: b.y + b.height / 2 }, steps = 22;
      for (let i = 1; i <= steps; i++) { const t = i / steps, k = t * t * (3 - 2 * t); await page.mouse.move(mouse.x + (to.x - mouse.x) * k, mouse.y + (to.y - mouse.y) * k); await page.waitForTimeout(16); }
      mouse = to;
      if (click) { await page.waitForTimeout(180); await page.mouse.click(to.x, to.y); }
    };
    for (const take of TAKES) {
      await page.goto(app.origin + take.path);
      const dir = await mkdtemp(join(CACHE, "take-")), cdp = await page.context().newCDPSession(page);
      const shots: { file: string; at: number }[] = [], writes: Promise<void>[] = [];
      cdp.on("Page.screencastFrame", (f) => {
        const file = `${String(shots.length).padStart(5, "0")}.jpg`;
        shots.push({ file, at: f.metadata.timestamp ?? Date.now() / 1000 }); writes.push(writeFile(join(dir, file), Buffer.from(f.data, "base64")));
        void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
      });
      await page.mouse.move(mouse.x, mouse.y);
      await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: 1920, maxHeight: 1080 });
      const began = Date.now();
      await take.walk(page, go);
      await wait(page, Math.max(0, take.minMs - (Date.now() - began)));
      const end = Date.now() / 1000;
      await cdp.send("Page.stopScreencast"); await Promise.all(writes); await cdp.detach();
      // Chromium sends a frame only when something changes; each one is held for the time it was really on screen.
      const list = shots.map((s, i) => `file '${s.file}'\nduration ${Math.max(0.001, (shots[i + 1]?.at ?? end) - s.at).toFixed(4)}`).join("\n") + `\nfile '${shots.at(-1)!.file}'\n`;
      await writeFile(join(dir, "list.txt"), list);
      const out = join(CACHE, `${take.id}.part.mp4`);
      await run("ffmpeg", [...QUIET, "-y", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"), "-vf", "fps=30,scale=1920:1080:out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-movflags", "+faststart", out], { signal });
      await rename(out, files[take.id]!); await rm(dir, { recursive: true, force: true });
    }
  } finally { await browser.close(); await app.close(); }
  return files;
}
export const readFootage = async (file: string) => ({ body: new Uint8Array(await readFile(file)), durationMs: (await probe(file, AbortSignal.timeout(20_000))).durationMs });
export const takeSpec = (t: Take, sceneKey: string): SceneSpec => sceneSpec.parse({ sceneKey, mode: "guided", goal: t.spec.title, start: { url: `https://harbor.example${t.path}` }, estimatedSeconds: 12, ...t.spec });
