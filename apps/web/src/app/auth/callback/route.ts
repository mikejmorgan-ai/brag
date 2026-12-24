import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfig } from "@/lib/config";
import { createDb } from "@/lib/session";

/** Finishes Google sign-in and email confirmation. Always lands on a fixed page, so it can't be an open redirect. */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  if (supabaseConfig) {
    const { auth } = await createDb();
    const code = q.get("code"), hash = q.get("token_hash");
    const r = code ? await auth.exchangeCodeForSession(code) : hash ? await auth.verifyOtp({ token_hash: hash, type: "email" }) : null;
    if (r && !r.error) return NextResponse.redirect(new URL("/projects", request.nextUrl.origin));
  }
  return NextResponse.redirect(new URL("/login?error=link", request.nextUrl.origin));
}
