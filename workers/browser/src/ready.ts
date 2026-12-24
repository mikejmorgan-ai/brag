import { chromium } from "playwright";

const RETRY_MS = 60_000;
let ready = false, checkedAt = 0;

/** Opens and closes a real browser with the settings jobs use. A failed check is tried again every minute. */
export async function browserReady(launch: () => Promise<{ close(): Promise<void> }> = () => chromium.launch({ chromiumSandbox: process.env.BRAG_CHROMIUM_SANDBOX !== "off", timeout: 20_000 })): Promise<boolean> {
  if (ready || (checkedAt && Date.now() - checkedAt < RETRY_MS)) return ready;
  checkedAt = Date.now();
  try { await (await launch()).close(); ready = true; }
  catch (e) { console.log(JSON.stringify({ level: "error", msg: "browser check failed", error: String(e).split("\n")[0]!.slice(0, 300) })); }
  return ready;
}
