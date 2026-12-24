import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@brag/contracts";
import { sampleMode, supabaseConfig } from "./config";

export type Db = SupabaseClient<Database>;
export interface LiveContext { mode: "live"; db: Db; userId: string; email: string; workspaceId: string }
export interface SampleContext { mode: "sample" }
export type AppContext = LiveContext | SampleContext;

/** Acts as the signed-in user. Row-level security applies to everything it does. */
export async function createDb(): Promise<Db> {
  if (!supabaseConfig) throw new Error("Supabase is not configured");
  const store = await cookies();
  return createServerClient<Database>(supabaseConfig.url, supabaseConfig.key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => { try { for (const c of list) store.set(c.name, c.value, c.options); } catch { /* Server Components can't set cookies; proxy.ts refreshes them. */ } },
    },
  });
}

/** Every protected page, action and route starts here. proxy.ts is a convenience, not the check. */
export const getContext = cache(async (): Promise<AppContext> => {
  if (sampleMode) return { mode: "sample" };
  if (!supabaseConfig) redirect("/setup");
  const db = await createDb();
  const { data } = await db.auth.getClaims();
  if (!data?.claims.sub) redirect("/login");
  const ws = await db.rpc("ensure_workspace");
  if (ws.error) throw new Error(`Workspace unavailable: ${ws.error.message}`);
  return { mode: "live", db, userId: data.claims.sub, email: String(data.claims.email ?? ""), workspaceId: ws.data };
});
