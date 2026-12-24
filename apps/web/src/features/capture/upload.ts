/**
 * Resumable upload (TUS 1.0) to Supabase Storage, as the signed-in user. Used instead of supabase-js's upload()
 * because that reports no progress and starts over after a dropped connection.
 */
const CHUNK = 6 * 1024 * 1024; // Supabase requires exactly this size for every part but the last.
const DELAYS = [1000, 2000, 4000, 8000];

export class UploadError extends Error {
  readonly retry: boolean;
  constructor(message: string, retry: boolean) { super(message); this.name = "UploadError"; this.retry = retry; }
}
export interface PatchResult { status: number; offset: number | null }
export type Patch = (url: string, headers: Record<string, string>, body: Blob, signal: AbortSignal, onBytes: (n: number) => void) => Promise<PatchResult>;
export interface UploadOptions {
  baseUrl: string; apiKey: string; token: () => Promise<string>;
  bucket: string; path: string; blob: Blob; mime: string; signal: AbortSignal;
  /** Bytes the browser has handed to the network for this file. */
  onBytes: (sent: number) => void;
  /** Kept by the caller so "Try again" continues where the last attempt stopped. */
  session: { id?: string };
  patch?: Patch; fetch?: typeof fetch; wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** fetch() can't report upload progress; XMLHttpRequest can. */
const xhrPatch: Patch = (url, headers, body, signal, onBytes) => new Promise((resolve, reject) => {
  const x = new XMLHttpRequest();
  const abort = () => x.abort();
  const done = () => signal.removeEventListener("abort", abort);
  x.open("PATCH", url);
  for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
  x.upload.onprogress = (e) => onBytes(e.loaded);
  x.onload = () => { done(); const o = x.getResponseHeader("Upload-Offset"); resolve({ status: x.status, offset: o === null ? null : Number(o) }); };
  x.onerror = () => { done(); reject(new UploadError("The connection dropped.", true)); };
  x.onabort = () => { done(); reject(signal.reason); };
  signal.addEventListener("abort", abort, { once: true });
  x.send(body);
});
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
  const stop = () => { clearTimeout(t); reject(signal.reason); };
  signal.addEventListener("abort", stop, { once: true });
});
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

function check(status: number) {
  if (status === 401 || status === 403 || status === 400) throw new UploadError("You don't have permission to upload to this project. Sign in again or ask the workspace owner.", false);
  if (status === 413) throw new UploadError("This file is too large to upload.", false);
  if (status === 415) throw new UploadError("Only WebM and MP4 videos can be uploaded.", false);
  if (status >= 300) throw new UploadError("The upload was interrupted.", true);
}

export async function uploadRecording(o: UploadOptions): Promise<void> {
  const send = o.fetch ?? fetch, patch = o.patch ?? xhrPatch, wait = o.wait ?? sleep, root = `${o.baseUrl}/storage/v1/upload/resumable`;
  const headers = async () => ({ authorization: `Bearer ${await o.token()}`, apikey: o.apiKey, "tus-resumable": "1.0.0" });
  // The path holds a random ID used for this take only, so "already exists" means an earlier attempt finished.
  const create = async (): Promise<"created" | "exists"> => {
    const meta = { bucketName: o.bucket, objectName: o.path, contentType: o.mime };
    const r = await send(root, { method: "POST", signal: o.signal, headers: { ...await headers(), "x-upsert": "false", "upload-length": String(o.blob.size),
      "upload-metadata": Object.entries(meta).map(([k, v]) => `${k} ${b64(v)}`).join(",") } });
    if (r.status === 409) return "exists";
    check(r.status);
    const id = r.headers.get("location")?.split("?")[0]?.split("/").pop();
    if (!id) throw new UploadError("The upload couldn't be started.", true);
    o.session.id = id;
    return "created";
  };
  /** Only the ID is taken from the server's answer, so parts always go to our own storage address. */
  const at = () => `${root}/${o.session.id}`;

  for (let failures = 0; ;) {
    try {
      let offset = 0;
      if (o.session.id) {
        const r = await send(at(), { method: "HEAD", signal: o.signal, headers: await headers() });
        if (r.status === 404 || r.status === 410) delete o.session.id;
        else { check(r.status); offset = Number(r.headers.get("upload-offset") ?? 0); }
      }
      if (!o.session.id && await create() === "exists") offset = o.blob.size;
      o.onBytes(offset);
      while (offset < o.blob.size) {
        const start = offset;
        const r = await patch(at(), { ...await headers(), "upload-offset": String(start), "content-type": "application/offset+octet-stream" },
          o.blob.slice(start, start + CHUNK), o.signal, (n) => o.onBytes(start + n));
        check(r.status);
        if (r.offset === null || r.offset <= start) throw new UploadError("The upload was interrupted.", true);
        offset = r.offset; failures = 0;
        o.onBytes(offset);
      }
      return;
    } catch (e) {
      o.signal.throwIfAborted();
      const known = e instanceof UploadError ? e : new UploadError("The connection dropped.", true);
      const delay = DELAYS[failures++];
      if (!known.retry) throw known;
      if (delay === undefined) throw new UploadError("The upload keeps failing. Check your connection and try again; it continues where it stopped.", true);
      await wait(delay, o.signal);
    }
  }
}
