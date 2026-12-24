"use server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { fail, invalid, ok, SAMPLE_READ_ONLY, type ActionResult } from "@/lib/result";
import { getContext } from "@/lib/session";

const request = z.object({ projectId: z.uuid(), type: z.enum(["webm", "mp4", "mov"]) });
export interface UploadTicket { path: string; token: string }

/** The server picks the private path and signs it for one upload. The browser never gets to name a location. */
export async function prepareUpload(input: z.input<typeof request>): Promise<ActionResult<UploadTicket>> {
  const ctx = await getContext();
  if (ctx.mode === "sample") return fail(SAMPLE_READ_ONLY);
  const r = request.safeParse(input);
  if (!r.success) return invalid(r.error);
  const project = await ctx.db.from("projects").select("id,workspace_id").eq("id", r.data.projectId).maybeSingle();
  if (!project.data) return fail("You don't have permission to record for this project.");
  const path = `${project.data.workspace_id}/${project.data.id}/${randomUUID()}.${r.data.type}`;
  const { data, error } = await ctx.db.storage.from("recordings").createSignedUploadUrl(path);
  return error ? fail("The upload couldn't start. Try again.") : ok({ path, token: data.token });
}
