import type { Metadata } from "next";
import { BLOCKED_REASONS, WORKER_KINDS, type BlockedCode, type JobKind } from "@brag/contracts";
import { PageHeader } from "@/components/ui";
import { googleAuthEnabled, supabaseConfig } from "@/lib/config";
import { getWorkers } from "@/lib/projects";
import { getContext } from "@/lib/session";
export const metadata: Metadata = { title: "Settings" };
export default async function Settings() {
  const ctx = await getContext();
  const workers = await getWorkers(ctx);
  const state = (kinds: readonly JobKind[]): [ok: boolean, text: string] => {
    const w = kinds.map((k) => workers.find((x) => x.kind === k));
    if (w.length && w.every((x) => x?.online)) return [true, "Worker online"];
    // `online` leaves out workers that reported a problem, so look for that problem before calling them offline.
    const why = w.find((x) => x && !x.online && x.unavailable)?.unavailable;
    return [false, why ? BLOCKED_REASONS[why as BlockedCode] ?? "Unavailable" : "No worker is online. Jobs will wait in the queue."];
  };
  const rows: [string, string, [boolean, string]][] = [
    ["Database and sign-in", "Supabase", supabaseConfig ? [true, "Connected"] : [false, BLOCKED_REASONS.database_not_configured]],
    ["Google sign-in", "Supabase Auth", googleAuthEnabled ? [true, "Shown on the sign-in page"] : [false, "Not turned on for this deployment"]],
    ["Reading your app", "Browser worker", state(["explore"])],
    ["Planning and scripts", "Claude, Gemini, Grok or DeepSeek", state(WORKER_KINDS.ai)],
    ["Voiceover", "ElevenLabs", state(["synthesize_voice"])],
    ["Checking recordings", "Media worker", state(["process_recording"])],
    ["Video rendering", "Media worker", state(["render_video"])],
  ];
  return (
    <>
      <PageHeader title="Settings and integrations">Live status, checked when this page loads. Keys are kept on the server and are never shown here.</PageHeader>
      <ul className="panel divide-y divide-line">{rows.map(([name, by, [on, text]]) => <li key={name} className="grid gap-1 px-6 py-5 sm:grid-cols-[1fr_1.4fr] sm:gap-6"><div><h2 className="font-semibold">{name}</h2><p className="text-sm text-muted">{by}</p></div><p className={on ? "text-ok" : "text-warn"}><strong className="font-semibold">{on ? "Ready" : "Blocked"}</strong><span className="text-muted">. {text}</span></p></li>)}</ul>
    </>
  );
}
