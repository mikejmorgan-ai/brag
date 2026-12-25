import { BlockedError } from "@brag/contracts";
import { openSession, type SessionOptions } from "@brag/browser";
import { assertNoHumanCheck } from "./perform.ts";

export interface DemoLogin { login_url: string; username: string; password: string }
type State = NonNullable<SessionOptions["storageState"]>;

/**
 * Signs in with the demo login in a browser that is never recorded, and returns only the resulting
 * cookies and storage. Errors are replaced with fixed wording: browser errors can quote what was typed.
 */
export async function signIn(login: DemoLogin, options: Pick<SessionOptions, "policy" | "resolver">, signal: AbortSignal): Promise<State> {
  const writes = { open: false };
  const session = await openSession({ ...options, allowWrites: () => writes.open });
  const close = () => void session.close();
  signal.addEventListener("abort", close, { once: true });
  try {
    const { page } = session;
    await page.goto(login.login_url, { waitUntil: "load", timeout: 20_000 });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    await assertNoHumanCheck(page);
    const password = page.locator('input[type="password"]').filter({ visible: true });
    await password.first().waitFor({ timeout: 5_000 }).catch(() => {});
    const form = page.locator("form").filter({ has: password });
    const name = form.locator('input[type="email"], input[type="text"], input:not([type])').filter({ visible: true });
    if ((await password.count()) !== 1 || (await form.count()) !== 1 || (await name.count()) < 1) throw new BlockedError("login_unsupported");
    await name.first().fill(login.username, { timeout: 5_000 });
    await password.fill(login.password, { timeout: 5_000 });
    const submit = form.locator('button[type="submit"], input[type="submit"], button:not([type])').filter({ visible: true });
    const before = session.blocked.length;
    writes.open = true;
    if ((await submit.count()) === 1) await submit.click({ timeout: 5_000 });
    else await password.press("Enter", { timeout: 5_000 });
    await password.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    writes.open = false;
    if (session.blocked.slice(before).some((b) => /^(navigation|request|write)/.test(b.reason))) throw new BlockedError("login_unsupported");
    await assertNoHumanCheck(page);
    if ((await password.count()) > 0) throw new BlockedError("demo_login_failed");
    return await session.context.storageState({ indexedDB: true });
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof BlockedError) throw e;
    throw new BlockedError("demo_login_failed");
  } finally {
    writes.open = false;
    signal.removeEventListener("abort", close);
    await session.close();
  }
}
