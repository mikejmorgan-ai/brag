/**
 * A public copy of Harbor for trying Brag's recording against. Everything in it is made up.
 * It keeps nothing on the server: what a visitor adds lives in their own cookie, and signing in starts over.
 */
import type http from "node:http";
import { handle, newHarbor, type Harbor } from "./server.ts";

const login = { email: "demo@harbor.example", password: "harbor-demo" };
const MAX = 20;

function restore(cookie: string): Harbor["contacts"] | null {
  const raw = /(?:^|; )harbor_data=([A-Za-z0-9_-]{1,3500})/.exec(cookie)?.[1];
  if (!raw) return null;
  try {
    const list: unknown = JSON.parse(Buffer.from(raw, "base64url").toString());
    if (!Array.isArray(list)) return null;
    const text = (v: unknown) => String(v ?? "").slice(0, 60);
    return list.slice(0, MAX).map((c, i) => ({ id: i + 1, name: text(c?.name), company: text(c?.company), stage: text(c?.stage), email: text(c?.email) }));
  } catch { return null; }
}

export default async function harbor(req: http.IncomingMessage, res: http.ServerResponse) {
  const state = newHarbor("demo");
  state.contacts = restore(req.headers.cookie ?? "") ?? state.contacts;
  if (req.method === "POST") {
    const writeHead = res.writeHead.bind(res);
    res.writeHead = ((code: number, headers: http.OutgoingHttpHeaders = {}) => {
      const data = `harbor_data=${Buffer.from(JSON.stringify(state.contacts.slice(-MAX))).toString("base64url")}; Path=/; HttpOnly; Secure; SameSite=Lax`;
      return writeHead(code, { ...headers, "set-cookie": [headers["set-cookie"] ?? [], data].flat().map(String) });
    }) as typeof res.writeHead;
  }
  await handle(state, { login, public: true }, req, res);
}
