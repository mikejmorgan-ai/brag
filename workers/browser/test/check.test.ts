import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { check } from "../src/perform";

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser.close(); });

const shows = async (html: string, text: string) => {
  const page = await browser.newPage();
  await page.setContent(html);
  const passed = await check(page, { kind: "assertVisible", target: { by: "text", text, exact: false }, timeoutMs: 500 });
  await page.close();
  return passed;
};
const announcer = '<div id="__next-route-announcer__">Treasure Library | Example</div>';

describe("an expected text", () => {
  it("passes when it is on screen more than once", async () => {
    expect(await shows(`<h1>Treasure Library</h1>${announcer}<p>Treasure Library</p>`, "Treasure Library")).toBe(true);
  });
  it("fails when only the Next.js route announcer has it", async () => {
    expect(await shows(`<h1>Loading</h1>${announcer}`, "Treasure Library")).toBe(false);
  });
});
