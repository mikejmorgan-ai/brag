import type { Page } from "playwright";
import { BlockedError, type AllowedMutation, type Assertion, type SceneAction, type SceneFailure, type SceneSpec, type TimelineEvent } from "@brag/contracts";
import { describe, elementFacts, measure, resolveOne, SceneError, toPlaywright, type BrowserSession } from "@brag/browser";
import { authorizeAction, type ActionPolicy } from "@brag/security";

/** Long enough for a viewer to follow. The renderer trims anything that stays still for too long. */
const PACE = { settle: 900, beforeAction: 500, afterAction: 700, result: 2000, typeDelay: 55, mouseSteps: 25 } as const;
const HUMAN_CHECK = /(recaptcha|hcaptcha|challenges\.cloudflare\.com|arkoselabs|funcaptcha)/i;

export interface PerformOptions {
  session: BrowserSession;
  spec: SceneSpec;
  allowedOrigins: readonly string[];
  allowedMutations: readonly AllowedMutation[];
  /** The session's request filter reads this, so writes are possible only during an authorized click. */
  writes: { open: boolean };
  /** When the recording began, so event times are measured from its first frame. */
  startedAt: number;
  /** Keep the result on screen until the take is at least this long, so the narration has footage to play over. */
  minMs?: number;
  signal: AbortSignal;
  log(type: string, message: string): Promise<void>;
}
export interface Performed { events: TimelineEvent[]; /** When the start page was ready. Footage before this is blank. */ readyMs: number }

export class SceneStopped extends Error {
  readonly failure: SceneFailure;
  constructor(code: SceneFailure["code"], message: string, actionIndex: number | null = null) {
    super(message);
    this.failure = { code, message: message.slice(0, 1000), actionIndex };
  }
}

/** Human checks end the run. Brag never works around them. */
export async function assertNoHumanCheck(page: Page) {
  if (page.frames().some((f) => HUMAN_CHECK.test(f.url())) || (await page.locator("[data-sitekey], .g-recaptcha, .h-captcha, .cf-turnstile").count()) > 0 || /^just a moment/i.test(await page.title()))
    throw new BlockedError("captcha_detected");
  if ((await page.locator('input[autocomplete="one-time-code"]').filter({ visible: true }).count()) > 0) throw new BlockedError("mfa_required");
}

/** A sign-in wall in the middle of a scene ends the run too: the scene never types into it. */
async function assertNoBarrier(page: Page) {
  await assertNoHumanCheck(page);
  if ((await page.locator('input[type="password"]').filter({ visible: true }).count()) > 0) throw new BlockedError("demo_login_required");
}

export async function check(page: Page, a: Assertion): Promise<boolean> {
  try {
    // An expected result only has to be on screen, so several matches are fine. Next.js copies the page
    // title into a hidden announcer after a link click, which a viewer never sees.
    if (a.kind === "assertVisible" && a.target.by === "text" && a.target.nth === undefined)
      return await toPlaywright(page, a.target).and(page.locator(":not(#__next-route-announcer__)")).filter({ visible: true })
        .first().waitFor({ state: "visible", timeout: a.timeoutMs }).then(() => true, () => false);
    if (a.kind === "assertVisible") { await resolveOne(page, a.target, a.timeoutMs); return true; }
    const deadline = Date.now() + a.timeoutMs;
    // A live region has no accessible name of its own, so text checks match by role and read the text.
    const target = a.target.by === "role" && ["status", "alert", "region"].includes(a.target.role)
      ? page.getByRole(a.target.role).filter({ visible: true }) : toPlaywright(page, a.target).filter({ visible: true });
    do {
      const texts = (await target.allInnerTexts().catch(() => [])).map((x) => x.trim());
      if (texts.some((x) => (a.match === "exact" ? x === a.text : x.includes(a.text)))) return true;
      await page.waitForTimeout(100);
    } while (Date.now() < deadline);
    return false;
  } catch (e) {
    if (e instanceof SceneError) return false;
    throw e;
  }
}

const expectation = (a: Assertion) => (a.kind === "assertText" ? `the text "${a.text}"` : describe(a.target));

export async function performScene(o: PerformOptions): Promise<Performed> {
  const { session: { page, blocked }, spec, signal } = o;
  const events: TimelineEvent[] = [];
  const now = () => Math.max(0, Date.now() - o.startedAt);
  const pause = async (ms: number) => { signal.throwIfAborted(); await page.waitForTimeout(ms); };
  const policy: ActionPolicy = { mode: "scene", allowedOrigins: o.allowedOrigins, allowedMutations: o.allowedMutations };
  const origin = () => new URL(page.url()).origin;
  const settle = () => page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const stayedInside = (from: number, index: number | null) => {
    const left = blocked.slice(from).find((b) => b.reason.startsWith("navigation"));
    if (left) throw new SceneStopped("navigation_blocked", `This step tried to leave your app for ${new URL(left.url).origin}.`, index);
  };

  if (spec.maskSelectors.length) throw new SceneStopped("mask_unverified", "This scene asks for something to be hidden, and Brag can't blur yet. Nothing was recorded.");

  const go = async (url: string, index: number | null) => {
    const decision = authorizeAction({ kind: "navigate", url }, policy, new URL(url).origin);
    if (!decision.allowed) throw new SceneStopped("action_not_authorized", decision.message, index);
    const from = blocked.length;
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
    stayedInside(from, index);
    if (!response) throw new SceneStopped("browser_error", "The page couldn't be opened.", index);
    await settle();
    await assertNoBarrier(page);
    if (response.status() === 401) throw new BlockedError("demo_login_required");
    if (response.status() >= 400) throw new SceneStopped("browser_error", `Your app answered with an error (${response.status()}).`, index);
  };

  await go(spec.start.url, null);
  for (const a of spec.preconditions)
    if (!(await check(page, a))) throw new SceneStopped("precondition_failed", `The starting screen didn't show ${expectation(a)}. Reset your app to its starting state and try again.`);
  const readyMs = now();
  await pause(PACE.settle);

  const perform = async (action: SceneAction, index: number) => {
    if (action.kind === "screenshot") return;
    if (action.kind === "navigate") {
      const startMs = now();
      await go(action.url, index);
      events.push({ type: "action", index, kind: action.kind, startMs, endMs: now(), box: null, point: null });
      return;
    }
    if (action.kind === "assertVisible" || action.kind === "assertText") {
      const startMs = now(), passed = await check(page, action);
      events.push({ type: "assertion", startMs, endMs: now(), passed, box: null });
      if (!passed) throw new SceneStopped("assertion_failed", `Expected ${expectation(action)}, and it didn't appear.`, index);
      return;
    }
    if (action.kind === "waitFor") {
      const startMs = now(), target = toPlaywright(page, action.target).filter({ visible: true }).first();
      await target.waitFor({ state: action.state, timeout: action.timeoutMs }).catch(() => { throw new SceneStopped("timeout", `Waited too long for ${describe(action.target)}.`, index); });
      events.push({ type: "action", index, kind: action.kind, startMs, endMs: now(), box: null, point: null });
      return;
    }
    if (action.kind === "scroll") {
      if (action.target) await (await resolveOne(page, action.target)).scrollIntoViewIfNeeded();
      else await page.mouse.wheel(0, action.deltaY ?? 600);
      await pause(PACE.afterAction);
      const at = await page.evaluate(() => ({ scrollX: window.scrollX, scrollY: window.scrollY }));
      events.push({ type: "scroll", startMs: now(), ...at });
      return;
    }

    const el = await resolveOne(page, action.target);
    await el.scrollIntoViewIfNeeded();
    const facts = await elementFacts(el);
    const decision = authorizeAction(action, policy, origin(), facts);
    if (!decision.allowed) throw new SceneStopped("action_not_authorized", decision.message, index);
    const box = await measure(el);
    const point = box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if (point) await page.mouse.move(point.x, point.y, { steps: PACE.mouseSteps });
    await pause(PACE.beforeAction);
    const from = blocked.length, startMs = now();
    try {
      o.writes.open = decision.mutation;
      if (action.kind === "click") await el.click({ timeout: 10_000 });
      else if (action.kind === "fill") { await el.fill("", { timeout: 10_000 }); await el.pressSequentially(action.value, { delay: PACE.typeDelay, timeout: 30_000 }); }
      else await el.selectOption({ label: action.option }, { timeout: 10_000 });
      const endMs = now();
      await pause(PACE.afterAction);
      await settle();
      events.push({ type: "action", index, kind: action.kind, startMs, endMs, box, point });
    } finally { o.writes.open = false; }
    stayedInside(from, index);
    if (blocked.slice(from).some((b) => b.reason.startsWith("write")))
      throw new SceneStopped("action_not_authorized", "Your app tried to save something during a step that wasn't authorized to change data.", index);
    await assertNoBarrier(page);
  };

  for (const [index, action] of spec.actions.entries()) {
    signal.throwIfAborted();
    await o.log("capture.step", `Step ${index + 1} of ${spec.actions.length}`);
    try { await perform(action, index); }
    catch (e) {
      signal.throwIfAborted();
      if (e instanceof SceneStopped || e instanceof BlockedError) throw e;
      if (e instanceof SceneError) throw new SceneStopped(e.code, e.message, index);
      throw new SceneStopped("browser_error", `Step ${index + 1} didn't work. Check that the control can be used.`, index);
    }
  }

  for (const a of spec.completion) {
    const startMs = now(), passed = await check(page, a);
    events.push({ type: "assertion", startMs, endMs: now(), passed, box: null });
    if (!passed) throw new SceneStopped("assertion_failed", `The steps ran, but ${expectation(a)} didn't appear.`);
  }
  for (const target of spec.highlights) {
    const el = await resolveOne(page, target, 2_000).catch(() => null), box = el && (await measure(el));
    if (box) events.push({ type: "highlight", startMs: now(), target, box });
  }
  const startMs = now();
  await pause(Math.max(PACE.result, (o.minMs ?? 0) - (now() - readyMs)));
  events.push({ type: "hold", startMs, endMs: now(), reason: "post_result" });
  return { events, readyMs };
}
