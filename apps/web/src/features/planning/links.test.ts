import { expect, test } from "vitest";
import { findLinks, pageText } from "./links.ts";

test("finds every address in a pasted sentence", () => {
  const { links, refused } = findLinks("The app is at https://app.example.com, and the marketing site is https://example.com. See example.com/pricing too. Mail me@example.org, e.g. about deck.pdf.");
  expect(links).toEqual(["https://app.example.com/", "https://example.com/", "https://example.com/pricing"]);
  expect(refused).toEqual([]);
});

test("refuses private addresses and addresses carrying a key", () => {
  const { links, refused } = findLinks("http://127.0.0.1/admin https://example.com/a?token=abc https://10.0.0.1/x");
  expect(links).toEqual([]);
  expect(refused.length).toBeGreaterThanOrEqual(2);
});

test("keeps the words of a page and drops code and markup", () => {
  const page = pageText(`<html><head><title>Acme &amp; Co</title><meta name="description" content="Invoices paid faster"></head><body><script>steal()</script><h1>Send an invoice</h1><p>In two steps.</p></body></html>`, "text/html; charset=utf-8");
  expect(page).toEqual({ title: "Acme & Co", text: "Invoices paid faster\nSend an invoice\nIn two steps." });
  expect(pageText("%PDF", "application/pdf").text).toBe("");
});
