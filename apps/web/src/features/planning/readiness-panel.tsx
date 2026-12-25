import "server-only";
import { Suspense } from "react";
import { Notice } from "@/components/ui";
import type { AppContext } from "@/lib/session";
import { AutoDraft } from "./auto-draft";
import { checkReadiness, fromReading, judge, type Readiness } from "./readiness";
import { ReadinessGate } from "./readiness-gate";

const KEEP_MS = 120_000;
const recent = new Map<string, { at: number; result: Promise<Readiness> }>();
/** Pages refresh while jobs run, so the same address isn't looked at again for two minutes. */
function quickLook(address: string): Promise<Readiness> {
  const hit = recent.get(address);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.result;
  if (recent.size > 500) recent.clear();
  const result = checkReadiness(address);
  recent.set(address, { at: Date.now(), result });
  return result;
}

async function judgeApp(ctx: AppContext, projectId: string, address: string): Promise<Readiness> {
  const quick = await quickLook(address);
  if (quick.verdict !== "unknown" || ctx.mode === "sample") return quick;
  const { data } = await ctx.db.from("application_pages").select("url,title,observation").eq("project_id", projectId).order("observed_at", { ascending: false }).limit(12);
  const origin = new URL(address).origin, read = fromReading((data ?? []).filter((p) => new URL(p.url).origin === origin), address);
  return read.length ? judge(read, "app") : quick;
}

interface Props { ctx: AppContext; projectId: string; address: string; startDraft?: boolean }
async function Result({ ctx, projectId, address, startDraft }: Props) {
  const { verdict, reasons } = await judgeApp(ctx, projectId, address);
  if (verdict === "issues") return <ReadinessGate reasons={reasons} projectId={projectId} startDraft={!!startDraft} />;
  return (
    <>
      {verdict === "ready" ? <p className="text-sm text-muted">Quick check: the public pages of your app look ready to film.</p>
        : <Notice tone="info" title="Brag couldn't check whether your app is ready">{reasons[0]} Have a look yourself before you make the video.</Notice>}
      {startDraft && <AutoDraft projectId={projectId} />}
    </>
  );
}
/** Shown before the script is written, which is where Brag starts spending. */
export function ReadinessCheck(props: Props) {
  return <Suspense fallback={<Notice tone="info" title="Taking a quick look at your app">This takes a few seconds.</Notice>}><Result {...props} /></Suspense>;
}
