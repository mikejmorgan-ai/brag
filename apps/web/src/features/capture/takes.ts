/**
 * Keeps each take in this browser (IndexedDB) while it's recorded, a second at a time, so a crash, a reload or a failed
 * upload doesn't lose it. Takes are deleted once accepted, when discarded, or after a day. Failing to save here never
 * stops a recording: it's a safety net, not the recording itself.
 */
export interface TakeInfo { id: string; projectId: string; sceneKey: string; captureHash: string; mimeType: string; startedAt: number; seconds: number; bytes: number; jobId: string | null }
const DAY = 24 * 60 * 60 * 1000;

let opening: Promise<IDBDatabase> | null = null;
const open = () => (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open("brag-takes", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("takes", { keyPath: "id" }); r.result.createObjectStore("pieces", { autoIncrement: true }).createIndex("take", "take"); };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => { opening = null; reject(r.error); };
}));
async function tx<T>(mode: IDBTransactionMode, work: (takes: IDBObjectStore, pieces: IDBObjectStore) => IDBRequest<T> | null): Promise<T | null> {
  const t = (await open()).transaction(["takes", "pieces"], mode);
  const r = work(t.objectStore("takes"), t.objectStore("pieces"));
  return new Promise((resolve, reject) => { t.oncomplete = () => resolve(r ? r.result : null); t.onerror = t.onabort = () => reject(t.error); });
}
const quiet = (p: Promise<unknown>) => p.then(() => {}, () => {});

export const saveTake = (take: TakeInfo, piece?: Blob) => quiet(tx("readwrite", (takes, pieces) => { takes.put(take); if (piece) pieces.add({ take: take.id, piece }); return null; }));
export const deleteTake = (id: string) => quiet(tx("readwrite", (takes, pieces) => {
  takes.delete(id);
  const c = pieces.index("take").openCursor(IDBKeyRange.only(id));
  c.onsuccess = () => { if (c.result) { c.result.delete(); c.result.continue(); } };
  return null;
}));
export async function loadTake(take: TakeInfo): Promise<Blob | null> {
  try {
    const rows = await tx("readonly", (_, pieces) => pieces.index("take").getAll(IDBKeyRange.only(take.id)) as IDBRequest<{ piece: Blob }[]>);
    return rows?.length ? new Blob(rows.map((r) => r.piece), { type: take.mimeType }) : null;
  } catch { return null; }
}
/** This project's saved takes, newest first. Removes anything older than a day, from any project. */
export async function listTakes(projectId: string): Promise<TakeInfo[]> {
  try {
    const all = (await tx("readonly", (takes) => takes.getAll() as IDBRequest<TakeInfo[]>)) ?? [];
    for (const old of all.filter((x) => x.startedAt < Date.now() - DAY)) void deleteTake(old.id);
    return all.filter((x) => x.projectId === projectId && x.startedAt >= Date.now() - DAY && x.bytes > 0).sort((a, b) => b.startedAt - a.startedAt);
  } catch { return []; }
}
