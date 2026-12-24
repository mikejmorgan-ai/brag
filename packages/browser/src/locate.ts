import type { Locator as PwLocator, Page } from "playwright";
import type { Box, Locator, SceneFailure } from "@brag/contracts";
import type { ElementFacts } from "@brag/security";

export class SceneError extends Error {
  readonly code: SceneFailure["code"];
  constructor(code: SceneFailure["code"], message: string) { super(message); this.name = "SceneError"; this.code = code; }
}

export const describe = (l: Locator): string =>
  l.by === "role" ? `${l.role} "${l.name}"` : l.by === "testId" ? `test ID "${l.id}"` : `${l.by} "${l.text}"`;

export function toPlaywright(page: Page, l: Locator): PwLocator {
  switch (l.by) {
    case "role": return page.getByRole(l.role, { name: l.name, exact: l.exact });
    case "label": return page.getByLabel(l.text, { exact: l.exact });
    case "testId": return page.getByTestId(l.id);
    case "text": return page.getByText(l.text, { exact: l.exact });
  }
}

/** Resolves to exactly one visible element or throws. Never picks among several matches. */
export async function resolveOne(page: Page, l: Locator, timeoutMs = 10_000): Promise<PwLocator> {
  const all = toPlaywright(page, l).filter({ visible: true });
  try { await all.first().waitFor({ state: "visible", timeout: timeoutMs }); }
  catch { throw new SceneError("locator_not_found", `Couldn't find ${describe(l)} on the page.`); }
  const count = await all.count();
  if (l.nth !== undefined) {
    if (l.nth >= count) throw new SceneError("locator_not_found", `Couldn't find match ${l.nth + 1} of ${describe(l)}.`);
    return all.nth(l.nth);
  }
  if (count > 1) throw new SceneError("locator_ambiguous", `${count} elements match ${describe(l)}. Pick one in the storyboard.`);
  return all;
}

/** Fixed, Brag-authored DOM read. Nothing from the model or the page is evaluated. */
export async function elementFacts(el: PwLocator): Promise<ElementFacts> {
  const aria = await el.ariaSnapshot().catch(() => "");
  const accessibleName = /^- [\w]+ "((?:[^"\\]|\\.)*)"/.exec(aria)?.[1]?.replace(/\\(.)/g, "$1") ?? (await el.innerText().catch(() => "")).trim();
  return { accessibleName, ...(await el.evaluate((n) => {
    const b = n.closest("button, input") as HTMLButtonElement | HTMLInputElement | null;
    return {
      isSubmit: !!b && !!b.form && ["submit", "image"].includes(b.type) && b.form.method !== "get",
      isPassword: n instanceof HTMLInputElement && n.type === "password",
      isFileInput: n instanceof HTMLInputElement && n.type === "file",
    };
  })) };
}

export const measure = async (el: PwLocator): Promise<Box | null> => el.boundingBox();
