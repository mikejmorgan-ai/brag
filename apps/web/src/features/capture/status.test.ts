import { describe, expect, it } from "vitest";
import { clock, sceneState, scriptLines, type JobRow, type RunRow } from "./status";

const scene = { scene_key: "s", capture_hash: "new" };
const run = (o: Partial<RunRow> = {}): RunRow => ({ job_id: "j0", scene_key: "s", capture_hash: "new", video_artifact_id: "a", finished_at: "2026-01-01T10:00:00Z", ...o });
const job = (o: Partial<JobRow> = {}): JobRow => ({ id: "j1", scene_key: "s", status: "failed", blocked_code: null, error: { message: "Blank." }, created_at: "2026-01-01T11:00:00Z", capture_hash: "new", ...o });

describe("scene status", () => {
  it("covers every state from saved rows", () => {
    expect(sceneState(scene, [], []).status).toBe("new");
    expect(sceneState(scene, [run({ scene_key: "other" })], []).status).toBe("new");
    expect(sceneState(scene, [run()], [])).toMatchObject({ status: "ready", video: { artifactId: "a" }, problem: null });
    expect(sceneState(scene, [run({ capture_hash: "old" })], []).status).toBe("stale");
    expect(sceneState(scene, [], [job({ status: "queued" })]).status).toBe("checking");
    expect(sceneState(scene, [], [job()])).toMatchObject({ status: "failed", problem: { message: "Blank." } });
    expect(sceneState(scene, [], [job({ status: "canceled" })]).status).toBe("new");
  });
  it("keeps good footage when a newer take fails or is being checked", () => {
    expect(sceneState(scene, [run()], [job()])).toMatchObject({ status: "ready", problem: { message: "Blank." } });
    expect(sceneState(scene, [run()], [job({ status: "running" })])).toMatchObject({ status: "checking", video: { artifactId: "a" } });
  });
  it("ignores failures that belong to older steps, and uses the newest take", () => {
    expect(sceneState(scene, [run({ capture_hash: "old" })], [job({ capture_hash: "old" })]).status).toBe("stale");
    expect(sceneState(scene, [run(), run({ video_artifact_id: "b", finished_at: "2026-01-01T12:00:00Z" })], []).video?.artifactId).toBe("b");
  });
});
describe("script pacing", () => {
  it("splits on sentences, not on dots inside words", () => {
    expect(scriptLines("Open example.com now. It took 3.5 seconds! Done", 150).map((l) => l.text)).toEqual(["Open example.com now.", "It took 3.5 seconds!", "Done"]);
    expect(scriptLines("One two three four five. Six", 150)[1]!.startSeconds).toBe(2);
    expect(scriptLines("  ", 150)).toEqual([]);
  });
  it("formats time", () => { expect(clock(65.9)).toBe("1:05"); });
});
