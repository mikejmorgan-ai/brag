/**
 * Development only: makes a silent and a fixture-voice video from three recordings of the fixture app, through the real
 * queue, database and storage. Usage: tsx test/make-samples.ts <folder with scene-1..3.mp4> <output folder>
 */
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const [from, to] = process.argv.slice(2).map((p) => resolve(p));
if (!from || !to) throw new Error("Give an input and an output folder.");
process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
const { admin, createTenant, deleteTenant } = await import("../../../tests/helpers.ts");
const { addRecording, approve, guided, runJob } = await import("./project.ts");
const { fixtureVoice } = await import("./fixture-voice.ts");
const { must } = await import("../src/ffmpeg.ts");

const t = await createTenant();
try {
  const focus = (startMs: number, endMs: number, x: number, y: number, width: number, height: number, highlight = false) => ({ startMs, endMs, x, y, width, height, highlight });
  const plan = [
    { spec: guided({ title: "See every client", onScreenText: ["Every client in one place"], narration: "Harbor keeps every client in one list, with their company and stage. Open a name, and their details are right there." }),
      focus: [focus(4000, 7800, 0.15, 0.04, 0.6, 0.34), focus(8100, 11700, 0.13, 0.02, 0.5, 0.3)] },
    { spec: guided({ title: "Add a contact", onScreenText: ["Add a client in seconds"], narration: "New lead? Open the form, type a name and a company, then add the contact. Harbor saves Jordan right away, with a stage and an email." }),
      focus: [focus(3000, 9300, 0.13, 0.02, 0.4, 0.42), focus(9600, 13100, 0.13, 0.02, 0.5, 0.3)] },
    { spec: guided({ title: "Read the summary", onScreenText: ["Know where you stand"], narration: "Then check Insights. One click tells you where your pipeline stands: four contacts, one won." }),
      focus: [focus(3000, 5900, 0.13, 0.02, 0.5, 0.25), focus(6200, 10267, 0.145, 0.198, 0.5, 0.2, true)] },
  ];
  const kit = await t.db.from("brand_kits").insert({ workspace_id: t.workspaceId, name: "Harbor", primary_color: "#5FD0A0", background_color: "#10201E", text_color: "#F3F7F5", opening_line: "Know every client by name", closing_line: "Keep every client in view" }).select("id").single();
  await t.db.from("projects").update({ brand_kit_id: kit.data!.id }).eq("id", t.projectId);
  await t.db.from("project_briefs").update({ application_url: "https://harbor.example/", call_to_action: "Start free", voice_id: "fixture-kal" }).eq("project_id", t.projectId);
  const version = await approve(t, plan.map((p) => p.spec), null, "From new lead to clear pipeline in Harbor");
  for (const [i, p] of plan.entries()) await addRecording(t, version, p.spec.sceneKey, join(from, `scene-${i + 1}.mp4`), { focus: p.focus });
  for (const p of plan) { const j = await runJob(t, "synthesize_voice", { voiceId: "fixture-kal" }, version, p.spec.sceneKey, fixtureVoice); if (j.status !== "completed") throw new Error(JSON.stringify(j.error)); }

  for (const [name, silent] of [["silent", true], ["fixture-voice", false]] as const) {
    const dir = join(to, name); await mkdir(dir, { recursive: true });
    const started = Date.now(), job = await runJob(t, "render_video", { silent }, version, undefined, fixtureVoice);
    if (job.status !== "completed") throw new Error(JSON.stringify([job.status, job.error]));
    const { data: files } = await admin.from("artifacts").select("*").eq("job_id", job.id), { data: render } = await admin.from("renders").select("qa,manifest").eq("job_id", job.id).single();
    for (const f of files ?? []) await writeFile(join(dir, `${f.kind}.${f.path.split(".").pop()}`), new Uint8Array(await (await admin.storage.from("artifacts").download(f.path)).data!.arrayBuffer()));
    const video = files!.find((f) => f.kind === "render_video")!;
    await writeFile(join(dir, "check.json"), JSON.stringify({ ...render, details: video.metadata, bytes: video.bytes }, null, 2));
    await must("ffmpeg", ["-v", "error", "-i", join(dir, "render_video.mp4"), "-vf", "fps=1,scale=480:-1,tile=6x9", "-frames:v", "1", "-y", join(dir, "contact-sheet.png")], AbortSignal.timeout(120_000), "sheet", "No contact sheet.");
    const secs = (Date.now() - started) / 1000, length = video.duration_ms! / 1000;
    console.log(`${name}: ${length.toFixed(1)} s of video in ${secs.toFixed(0)} s (${(secs / length).toFixed(1)}x)`);
  }
} finally { await deleteTenant(t); }
