import "server-only";
import { randomUUID } from "node:crypto";
import { fetchPublic } from "@brag/security";
import type { LiveContext } from "@/lib/session";
import { sniffImage, type Fetcher } from "./scan";

export const fetchPage: Fetcher = (url, o) => fetchPublic(url, o);

/** Stores a logo in the workspace's private folder. Returns its path, or null if storage refused it. */
export async function storeLogo(ctx: LiveContext, bytes: Uint8Array): Promise<string | null> {
  const type = sniffImage(bytes);
  if (!type) return null;
  const path = `${ctx.workspaceId}/${randomUUID()}.${type.split("/")[1]}`;
  const up = await ctx.db.storage.from("brand").upload(path, bytes, { contentType: type });
  return up.error ? null : path;
}
