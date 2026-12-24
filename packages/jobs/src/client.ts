import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@brag/contracts";

export type Db = SupabaseClient<Database>;

/** Elevated client for workers. Never import this package from the web app. */
export function createWorkerDb(env: Record<string, string | undefined> = process.env): Db {
  const url = env.SUPABASE_URL, key = env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required to run a worker.");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
