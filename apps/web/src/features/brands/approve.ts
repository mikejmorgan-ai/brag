import "server-only";
import { brandKit } from "@brag/contracts";
import { z } from "zod";
import type { LiveContext } from "@/lib/session";
import { homePage } from "./scan";
import { fetchPage, storeLogo } from "./server";

const extra = z.object({ id: z.uuid().optional(), update: z.boolean().optional(), logoUrl: z.string().max(2048).optional() });

/**
 * Saves what the person approved on New video and returns the brand to use. An existing brand is
 * only rewritten when they asked, and only its colors.
 */
export async function approvedSiteBrand(ctx: LiveContext, form: FormData): Promise<string | null> {
  let raw: unknown;
  try { raw = JSON.parse(String(form.get("siteBrand") || "null")); } catch { return null; }
  const choice = extra.safeParse(raw);
  const input = brandKit.safeParse(raw);
  if (!choice.success || !input.success) return null;
  const b = input.data, { id, update, logoUrl } = choice.data;
  const colors = { primary_color: b.primaryColor, background_color: b.backgroundColor, text_color: b.textColor };
  if (id) {
    // Row security keeps both calls inside the person's own workspace.
    if (update) await ctx.db.from("brand_kits").update(colors).eq("id", id).eq("workspace_id", ctx.workspaceId);
    const kept = await ctx.db.from("brand_kits").select("id").eq("id", id).eq("workspace_id", ctx.workspaceId).maybeSingle();
    return kept.data?.id ?? null;
  }
  const website = homePage(b.website);
  if (!website) return null;
  const found = logoUrl ? await fetchPage(logoUrl, { maxBytes: 300_000 }).catch(() => null) : null;
  const logo = found?.status === 200 ? await storeLogo(ctx, found.body) : null;
  const made = await ctx.db.from("brand_kits").insert({ workspace_id: ctx.workspaceId, name: b.name, website, ...colors, opening_line: b.openingLine, closing_line: b.closingLine, ...(logo && { logo_path: logo }) }).select("id").single();
  return made.data?.id ?? null;
}
