import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { CAPTURE_VIEWPORT } from "@brag/contracts";
import { canNavigate, canRequest, createNetworkPolicy, startEgressProxy, type EgressProxy, type NetworkPolicy, type Resolver } from "@brag/security";

export interface SessionOptions {
  policy: NetworkPolicy;
  /** Read at request time, so an authorized mutation can open the window only while it runs. */
  allowWrites: () => boolean;
  recordVideoDir?: string;
  /** Cookies and storage from a sign-in done in another, unrecorded session. */
  storageState?: Awaited<ReturnType<BrowserContext["storageState"]>>;
  resolver?: Resolver;
}
export interface BrowserSession {
  context: BrowserContext;
  page: Page;
  blocked: { url: string; reason: string }[];
  close(): Promise<void>;
}

/** What Chromium may read from the worker's environment. It opens other people's pages, so it gets none of our keys. */
const BROWSER_ENV = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TZ", "FONTCONFIG_PATH", "FONTCONFIG_FILE"];
export const browserEnv = (env: Record<string, string | undefined> = process.env): Record<string, string> =>
  Object.fromEntries(BROWSER_ENV.flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]]])));

const strip = (u: string) => u.split(/[?#]/)[0]!.slice(0, 300);

/**
 * One isolated, disposable browser per job. Two layers enforce the same policy: request interception
 * (clear reasons, method checks) and the egress proxy (DNS pinning, anything interception can't see).
 */
export async function openSession(options: SessionOptions): Promise<BrowserSession> {
  const policy = createNetworkPolicy(options.policy);
  const blocked: BrowserSession["blocked"] = [];
  const block = (url: string, reason: string) => { if (blocked.length < 200) blocked.push({ url: strip(url), reason }); };
  let proxy: EgressProxy | undefined, browser: Browser | undefined;
  const close = async () => { await browser?.close().catch(() => {}); await proxy?.close(); };
  try {
    proxy = await startEgressProxy(policy, options.resolver);
    browser = await chromium.launch({
      proxy: { server: proxy.url },
      env: browserEnv(),
      // Chromium's own sandbox stays on; the container must allow user namespaces.
      chromiumSandbox: process.env.BRAG_CHROMIUM_SANDBOX !== "off",
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-background-networking"],
    });
    let page: Page | undefined;
    const context = await browser.newContext({
      viewport: CAPTURE_VIEWPORT, deviceScaleFactor: 1, serviceWorkers: "block", acceptDownloads: false, permissions: [], locale: "en-US",
      ...(options.storageState ? { storageState: options.storageState } : {}),
      ...(options.recordVideoDir ? { recordVideo: { dir: options.recordVideoDir, size: CAPTURE_VIEWPORT } } : {}),
    });
    await context.route("**/*", async (route) => {
      const req = route.request();
      const url = req.url();
      let nav = false;
      if (req.isNavigationRequest()) {
        // Playwright has no frame yet for a new window's first request: that is always a popup.
        try { nav = req.frame().parentFrame() === null && req.frame().page() === page; if (!nav && req.frame().parentFrame() === null) throw new Error(); }
        catch { block(url, "popup"); return route.abort("blockedbyclient"); }
      }
      const write = !["GET", "HEAD", "OPTIONS"].includes(req.method());
      const reason = nav && !canNavigate(policy, url) ? "navigation outside the authorized origins"
        : !canRequest(policy, url) ? "request outside the authorized origins"
        : write && !options.allowWrites() ? "write request without authorization" : null;
      if (reason) { block(url, reason); return route.abort("blockedbyclient"); }
      return route.continue();
    });
    await context.routeWebSocket(/.*/, (ws) => {
      if (canRequest(policy, ws.url())) ws.connectToServer(); else { block(ws.url(), "socket outside the authorized origins"); void ws.close(); }
    });
    const main = (page = await context.newPage());
    context.on("page", (p) => { void p.close().catch(() => {}); });
    main.on("dialog", (d) => { block(main.url(), `${d.type()} dialog dismissed`); void d.dismiss().catch(() => {}); });
    main.on("download", (d) => { block(d.url(), "download"); void d.cancel().catch(() => {}); });
    return { context, page: main, blocked, close };
  } catch (e) { await close(); throw e; }
}
