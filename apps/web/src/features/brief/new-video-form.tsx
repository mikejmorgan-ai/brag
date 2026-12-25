"use client";
import { useState } from "react";
import { BriefForm, type Draft } from "@/components/brief-form";
import type { BrandView } from "@/lib/projects";
import { CompanyBrief } from "./company-brief";
import type { Imported } from "./parse";

function toDraft(i: Imported, sourceBrief: string): Draft {
  const { name, brand, durationSeconds, tone, applicationUrl, audience, primaryWorkflow, objective, featuresEmphasize, featuresExclude, callToAction, pronunciations } = i;
  return { name, newBrandKit: brand?.name ?? null, brief: { applicationUrl, audience, primaryWorkflow, objective, featuresEmphasize, featuresExclude, callToAction, pronunciations, sourceBrief, ...(durationSeconds && { durationSeconds }), ...(tone && { tone }) } };
}

export function NewVideoForm({ brandKits, brand }: { brandKits: BrandView[]; brand?: BrandView }) {
  // The form reads its starting values once, so each import mounts a fresh one.
  const [draft, setDraft] = useState<{ n: number; value: Draft } | null>(null);
  return <>
    <CompanyBrief onImport={(imported, source) => setDraft({ n: (draft?.n ?? 0) + 1, value: toDraft(imported, source) })} />
    <BriefForm key={draft?.n ?? 0} project={null} brandKits={brandKits} draft={draft?.value} brand={brand} />
  </>;
}
