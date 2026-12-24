"use client";
import { useState } from "react";
import { saveBrandKit } from "@/app/actions";
import type { BrandView } from "@/lib/projects";
import { ActionForm } from "./action-form";
import { Field, describedBy } from "./ui";

const luminance = (h: string) => { const c = [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
export function BrandForm({ kit }: { kit: BrandView | null }) {
  const [v, set] = useState({ primaryColor: kit?.primaryColor ?? "#4C7DFF", backgroundColor: kit?.backgroundColor ?? "#0F1216", textColor: kit?.textColor ?? "#F4F6FA", openingLine: kit?.openingLine ?? "", closingLine: kit?.closingLine ?? "" });
  const id = (n: string) => `${kit?.id ?? "new"}-${n}`;
  const valid = [v.primaryColor, v.backgroundColor, v.textColor].every((c) => /^#[0-9a-f]{6}$/i.test(c));
  const ratio = valid ? contrast(v.backgroundColor, v.textColor) : null;
  return (
    <ActionForm action={saveBrandKit.bind(null, kit?.id ?? null)} submit={kit ? "Save changes" : "Create brand kit"}>
      {(e) => <div className="grid gap-8 lg:grid-cols-2">
        <div className="space-y-5">
          <Field id={id("name")} label="Name" error={e.name}><input id={id("name")} name="name" defaultValue={kit?.name ?? ""} className="field" aria-invalid={!!e.name} aria-describedby={describedBy(id("name"), null, e.name)} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">{([["primaryColor", "Accent"], ["backgroundColor", "Background"], ["textColor", "Text"]] as const).map(([k, l]) => <Field key={k} id={id(k)} label={l} error={e[k]}>
            <span className="flex gap-2"><input type="color" aria-label={`${l} color picker`} value={/^#[0-9a-f]{6}$/i.test(v[k]) ? v[k] : "#000000"} onChange={(ev) => set({ ...v, [k]: ev.target.value.toUpperCase() })} className="h-11 w-11 shrink-0 cursor-pointer rounded-lg border border-line-strong bg-ink p-1" />
              <input id={id(k)} name={k} value={v[k]} onChange={(ev) => set({ ...v, [k]: ev.target.value })} className="field timecode" aria-invalid={!!e[k]} /></span></Field>)}</div>
          {ratio !== null && ratio < 4.5 && <p role="status" className="text-warn">Text on this background is hard to read ({ratio.toFixed(1)} to 1). Aim for at least 4.5 to 1.</p>}
          <Field id={id("openingLine")} label="Opening line"><input id={id("openingLine")} name="openingLine" maxLength={120} value={v.openingLine} onChange={(ev) => set({ ...v, openingLine: ev.target.value })} className="field" /></Field>
          <Field id={id("closingLine")} label="Closing line"><input id={id("closingLine")} name="closingLine" maxLength={120} value={v.closingLine} onChange={(ev) => set({ ...v, closingLine: ev.target.value })} className="field" /></Field>
          <Field id={id("logo")} label="Logo" hint={kit?.logoPath ? "A logo is saved. Choose a file to replace it." : "PNG, JPEG or WebP, up to 2 MB."} error={e.logo}><input id={id("logo")} name="logo" type="file" accept="image/png,image/jpeg,image/webp" className="field" aria-invalid={!!e.logo} aria-describedby={describedBy(id("logo"), true, e.logo)} /></Field>
        </div>
        <figure><div className="flex aspect-video flex-col justify-center rounded-xl border border-line px-[10%]" style={{ background: valid ? v.backgroundColor : "#000", color: valid ? v.textColor : "#fff" }}><span className="mb-4 block h-1.5 w-14" style={{ background: v.primaryColor }} /><span className="text-3xl font-bold leading-tight">{v.openingLine || "Your opening line"}</span></div><figcaption className="mt-2 text-sm text-muted">Colors and text only. The finished opening is animated when you render.</figcaption></figure>
      </div>}
    </ActionForm>
  );
}
