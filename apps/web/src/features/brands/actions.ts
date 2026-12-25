"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { listBrandKits } from "@/lib/projects";
import { dbError, fail, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext } from "@/lib/session";
import { brandSite, homePage, scanSite, suggestBrand, type Scan, type Suggestion } from "./scan";
import { fetchPage, storeLogo } from "./server";

/** One screenful. Keeps a single request, and its response, small. */
const BATCH = 10;
const sites = z.array(z.string().max(300)).min(1).max(BATCH);

export async function suggestFromWebsite(website: string): Promise<ActionResult<Scan>> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const home = homePage(z.string().max(300).catch("").parse(website));
  if (!home) return fail("Enter a website, such as example.com.");
  try { return ok(await scanSite(home, fetchPage)); }
  catch (e) {
    console.warn(JSON.stringify({ msg: "brand scan failed", host: new URL(home).hostname, error: (e as Error).message }));
    return fail("That site couldn't be read. Check the address, or fill in the fields yourself.");
  }
}

/**
 * The brand for an app's address. The company's main site is read first, since that is where the
 * brand is set; the app's own address is the fallback.
 */
export async function proposeBrand(address: string): Promise<ActionResult<Suggestion>> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const value = z.string().max(2000).catch("").parse(address);
  const site = brandSite(value), own = homePage(value);
  if (!site || !own) return fail("Enter your app's web address first.");
  for (const home of new Set([`https://${site}/`, own])) {
    try {
      const { brand } = await suggestBrand(home, fetchPage);
      if (brand.accent || brand.background) return ok(brand);
    } catch (e) {
      console.warn(JSON.stringify({ msg: "brand proposal failed", host: new URL(home).hostname, error: (e as Error).message }));
    }
  }
  return fail("Brag couldn't find colors on your site. You can set them on the Brands page.");
}

/** Logos for a list of companies. A site that can't be read is left out. */
export async function previewCompanies(websites: string[]): Promise<ActionResult<Suggestion[]>> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const list = sites.safeParse(websites);
  if (!list.success) return fail("Choose up to 10 companies at a time.");
  const found = await Promise.all(list.data.map(async (w) => {
    const home = homePage(w);
    try { return home ? (await suggestBrand(home, fetchPage)).brand : null; } catch { return null; }
  }));
  return ok(found.filter((b): b is Suggestion => !!b));
}

/** One brand per company, filled from its own website. Brands already saved are skipped. */
export async function addBrands(companies: { name: string; website: string }[]): Promise<ActionResult> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const input = z.array(z.object({ name: z.string().trim().min(1).max(80), website: z.string().max(300) })).min(1).max(BATCH).safeParse(companies);
  if (!input.success) return fail("Choose up to 10 companies at a time.");
  const have = new Set((await listBrandKits(ctx)).map((k) => homePage(k.website)));
  const rows = await Promise.all(input.data.map(async (c) => {
    const website = homePage(c.website);
    if (!website || have.has(website)) return null;
    have.add(website);
    const s = await suggestBrand(website, fetchPage).then((r) => r.brand).catch(() => null);
    const logo = s?.logo ? await storeLogo(ctx, Buffer.from(s.logo.dataUrl.split(",")[1]!, "base64")) : null;
    return { workspace_id: ctx.workspaceId, name: c.name, website, opening_line: s?.openingLines[0] ?? `Meet ${c.name}`.slice(0, 120),
      closing_line: s?.closingLines[0] ?? "", ...(s?.accent && { primary_color: s.accent }), ...(s?.background && s.text && { background_color: s.background, text_color: s.text }), ...(logo && { logo_path: logo }) };
  }));
  const add = rows.filter((r) => !!r);
  if (!add.length) return fail("Those brands are already saved.");
  const r = await ctx.db.from("brand_kits").insert(add, { defaultToNull: false });
  if (r.error) return dbError(r.error);
  revalidatePath("/brand");
  return ok(null, `Added ${add.length} ${add.length === 1 ? "brand" : "brands"}`);
}
