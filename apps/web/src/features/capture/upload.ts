/**
 * A small client for the TUS resumable upload protocol, which Supabase recommends above 6 MB. It sends the file
 * straight to private storage in 6 MB pieces, so a dropped connection continues from the last piece instead of starting over.
 */
const PIECE = 6 * 1024 * 1024; // Fixed by Supabase Storage.
const RETRY_AFTER = [0, 1000, 3000, 7000];

export class UploadError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(status === 413 ? "This recording is too large. The limit is 500 MB." : status === 0 ? "The connection dropped during the upload." : "The upload was refused. Try again.");
    this.name = "UploadError"; this.status = status;
  }
}
const base64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

export class ResumableUpload {
  #url: string | null = null;
  #abort = new AbortController();
  readonly #o: { baseUrl: string; apiKey: string; token: string; path: string; file: Blob; contentType: string };
  constructor(options: { baseUrl: string; apiKey: string; token: string; path: string; file: Blob; contentType: string }) { this.#o = options; }

  /** Starts, or continues after a failure. Progress is bytes the server's connection has really taken. */
  async run(onProgress: (sentBytes: number) => void): Promise<void> {
    this.#abort = new AbortController();
    const { file } = this.#o;
    let offset = this.#url ? await this.#offset() : 0;
    onProgress(offset);
    this.#url ??= await this.#create();
    for (let failures = 0; offset < file.size;) {
      try {
        const at = offset;
        const r = await this.#send("PATCH", this.#url, { "Upload-Offset": String(at), "Content-Type": "application/offset+octet-stream" }, file.slice(at, at + PIECE), (n) => onProgress(at + n));
        const next = Number(r.getResponseHeader("Upload-Offset"));
        if (!(next > at)) throw new UploadError(r.status);
        offset = next; failures = 0; onProgress(offset);
      } catch (e) {
        if (!(e instanceof UploadError) || (e.status >= 400 && e.status < 500 && ![409, 423, 429].includes(e.status)) || failures >= RETRY_AFTER.length) throw e;
        await this.#pause(RETRY_AFTER[failures++]!);
        offset = await this.#offset().catch((x: unknown) => { if (x instanceof UploadError && x.status === 0) return offset; throw x; });
      }
    }
  }
  /** Stops and asks storage to drop what was sent. */
  cancel() {
    this.#abort.abort();
    const url = this.#url;
    if (url) { this.#url = null; this.#abort = new AbortController(); void this.#send("DELETE", url, {}).catch(() => {}); }
  }
  async #create() {
    const { file, path, contentType, baseUrl } = this.#o;
    const metadata = { bucketName: "recordings", objectName: path, contentType, cacheControl: "0" };
    const endpoint = `${baseUrl}/storage/v1/upload/resumable/sign`;
    const r = await this.#send("POST", endpoint, { "Upload-Length": String(file.size), "Upload-Metadata": Object.entries(metadata).map(([k, v]) => `${k} ${base64(v)}`).join(",") });
    const location = r.getResponseHeader("Location");
    if (!location) throw new UploadError(r.status);
    return new URL(location, endpoint).href;
  }
  async #offset() { return Number((await this.#send("HEAD", this.#url!, {})).getResponseHeader("Upload-Offset")) || 0; }
  #pause(ms: number) {
    const { signal } = this.#abort;
    return new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Canceled", "AbortError")); }, { once: true });
    });
  }
  /** XMLHttpRequest because fetch can't report how much of a request has been sent. */
  #send(method: string, url: string, headers: Record<string, string>, body?: Blob, onProgress?: (n: number) => void) {
    const { signal } = this.#abort;
    return new Promise<XMLHttpRequest>((resolve, reject) => {
      const x = new XMLHttpRequest();
      const stop = () => x.abort();
      x.open(method, url);
      for (const [k, v] of Object.entries({ "Tus-Resumable": "1.0.0", "x-signature": this.#o.token, apikey: this.#o.apiKey, ...headers })) x.setRequestHeader(k, v);
      if (onProgress) x.upload.onprogress = (e) => onProgress(e.loaded);
      x.onabort = () => reject(new DOMException("Canceled", "AbortError"));
      x.onerror = () => reject(new UploadError(0));
      x.onload = () => (x.status >= 200 && x.status < 300 ? resolve(x) : reject(new UploadError(x.status)));
      x.onloadend = () => signal.removeEventListener("abort", stop);
      signal.addEventListener("abort", stop, { once: true });
      x.send(body);
    });
  }
}
