import type { Db } from "./client.ts";

/** Erases stored files whose project was deleted, and raw uploads nobody used. Returns how many were removed. */
export async function sweepFiles(db: Db): Promise<number> {
  let removed = 0;
  for (let round = 0; round < 20; round++) {
    const { data, error } = await db.rpc("stale_files", { p_limit: 500 });
    if (error) throw new Error(`stale_files failed: ${error.message}`);
    if (!data.length) break;
    let now = 0;
    for (const bucket of new Set(data.map((f) => f.bucket))) {
      const gone = await db.storage.from(bucket).remove(data.filter((f) => f.bucket === bucket).map((f) => f.path));
      if (gone.error) throw new Error(`Stored files couldn't be removed: ${gone.error.message}`);
      now += gone.data.length;
    }
    removed += now;
    // Nothing moved, so asking again would return the same list.
    if (!now) break;
  }
  return removed;
}

/** Runs now and then every few minutes. A failure is logged and tried again; it never stops the worker. */
export function keepSwept(db: Db, everyMs = 5 * 60_000) {
  const print = (level: string, msg: string, extra: object) => console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, ...extra }));
  const once = () => sweepFiles(db).then((removed) => { if (removed) print("info", "stale files removed", { removed }); }, (e: unknown) => print("warn", "file cleanup failed", { error: String(e) }));
  void once();
  setInterval(() => void once(), everyMs).unref();
}
