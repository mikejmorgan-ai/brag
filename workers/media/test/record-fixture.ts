/** TEST HELPER: records the fixture app in a real browser, as a founder's screen recording would arrive after checking. */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { startDemoApp } from "@brag/demo-app";
import { must } from "../src/ffmpeg.ts";

export async function recordFixture(dir: string, name: string, path: string, steps: (page: Page) => Promise<void>): Promise<string> {
  const app = await startDemoApp(), browser = await chromium.launch({ chromiumSandbox: process.getuid?.() !== 0 });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(app.origin + path);
    const cdp = await page.context().newCDPSession(page), shots: { file: string; at: number }[] = [], writes: Promise<void>[] = [];
    cdp.on("Page.screencastFrame", (f) => {
      const file = join(dir, `${name}-${shots.length}.jpg`);
      shots.push({ file, at: f.metadata.timestamp ?? Date.now() / 1000 });
      writes.push(writeFile(file, Buffer.from(f.data, "base64")));
      void cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: 1920, maxHeight: 1080 });
    await page.waitForTimeout(800); await steps(page); await page.waitForTimeout(1500);
    await cdp.send("Page.stopScreencast"); await Promise.all(writes);
    const end = Date.now() / 1000, listing = join(dir, `${name}.txt`), out = join(dir, `${name}.mp4`);
    await writeFile(listing, shots.map((s, i) => `file '${s.file}'\nduration ${Math.max(0.001, (shots[i + 1]?.at ?? end) - s.at).toFixed(4)}`).join("\n") + `\nfile '${shots.at(-1)!.file}'\n`);
    await must("ffmpeg", ["-v", "error", "-f", "concat", "-safe", "0", "-i", listing, "-an", "-vf", "fps=30,scale=1920:1080:out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-r", "30", "-y", out], AbortSignal.timeout(120_000), "fixture_recording", "The fixture recording failed.");
    return out;
  } finally { await browser.close(); await app.close(); }
}
