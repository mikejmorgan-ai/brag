import { z } from "zod";
import { getContext } from "@/lib/session";

/** Redirects to a two-minute signed link. Both the row lookup and the signing run as the user under RLS. */
export async function GET(request: Request, { params }: { params: Promise<{ artifactId: string }> }) {
  const ctx = await getContext();
  const id = z.uuid().safeParse((await params).artifactId);
  const missing = () => Response.json({ error: "not_found" }, { status: 404 });
  if (ctx.mode === "sample" || !id.success) return missing();
  const { data } = await ctx.db.from("artifacts").select("bucket,path,kind").eq("id", id.data).not("verified_at", "is", null).maybeSingle();
  if (!data) return missing();
  const download = new URL(request.url).searchParams.has("download");
  const signed = await ctx.db.storage.from(data.bucket).createSignedUrl(data.path, 120, download ? { download: `brag-${data.kind.replaceAll("_", "-")}.${data.path.split(".").pop()}` } : {});
  if (signed.error) return missing();
  return new Response(null, { status: 302, headers: { location: signed.data.signedUrl, "cache-control": "private, no-store" } });
}
