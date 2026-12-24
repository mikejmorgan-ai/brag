import { supabaseConfig } from "@/lib/config";
export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({ web: "ok", database: supabaseConfig ? "configured" : "not_configured" }, { status: supabaseConfig ? 200 : 503 });
}
