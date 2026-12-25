"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveBrandKit } from "@/app/actions";
import { suggestFromWebsite } from "@/features/brands/actions";
import type { Scan } from "@/features/brands/scan";
import type { BrandView } from "@/lib/projects";
import { ActionForm } from "./action-form";
import { Button, Field, describedBy } from "./ui";

const luminance = (h: string) => { const c = [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
export function BrandForm({ kit, defaultWebsite = "", autoSuggest = false, onScan }: { kit: BrandView | null; defaultWebsite?: string; autoSuggest?: boolean; onScan?: (s: Scan) => void }) {
  const [v, set] = useState({ name: kit?.name ?? "", website: kit?.website || defaultWebsite, primaryColor: kit?.primaryColor ?? "#4C7DFF", backgroundColor: kit?.backgroundColor ?? "#0F1216", textColor: kit?.textColor ?? "#F4F6FA", openingLine: kit?.openingLine ?? "", closingLine: kit?.closingLine ?? "" });
  const [found, setFound] = useState<Scan["brand"] | null>(null);
  const [useLogo, setUseLogo] = useState(true);
  const [problem, setProblem] = useState("");
  const [looking, look] = useTransition();
  // Fills only what's still empty, so nothing the person typed is replaced.
  const suggest = (quiet = false) => look(async () => {
    setProblem("");
    const r = await suggestFromWebsite(v.website);
    if (!r.ok) { if (!quiet) setProblem(r.error); return; }
    const b = r.data.brand;
    setFound(b); setUseLogo(!kit?.logoPath); onScan?.(r.data);
    set((now) => ({ ...now, name: now.name || b.name, openingLine: now.openingLine || (b.openingLines[0] ?? ""), closingLine: now.closingLine || (b.closingLines[0] ?? ""),
      primaryColor: !kit && b.accent && now.primaryColor === "#4C7DFF" ? b.accent : now.primaryColor }));
  });
  const asked = useRef(false);
  useEffect(() => { if (autoSuggest && !asked.current) { asked.current = true; suggest(true); } });
  const id = (n: string) => `${kit?.id ?? "new"}-${n}`;
  const valid = [v.primaryColor, v.backgroundColor, v.textColor].every((c) => /^#[0-9a-f]{6}$/i.test(c));
  const ratio = valid ? contrast(v.backgroundColor, v.textColor) : null;
  return (
    <ActionForm action={saveBrandKit.bind(null, kit?.id ?? null)} submit={kit ? "Save changes" : "Create brand"}>
      {(e) => <div className="grid gap-8 lg:grid-cols-2">
        <div className="space-y-5">
          <Field id={id("website")} label="Website" hint="Suggests the name, lines, color and logo. Change anything you like.">
            <span className="flex gap-2"><input id={id("website")} name="website" value={v.website} placeholder="example.com" onChange={(ev) => set({ ...v, website: ev.target.value })} onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); suggest(); } }} className="field" aria-describedby={describedBy(id("website"), true)} />
              <Button variant="secondary" className="shrink-0" disabled={looking || !v.website.trim()} onClick={() => suggest()}>{looking ? "Reading…" : "Suggest"}</Button></span>
          </Field>
          {problem && <p role="alert" className="text-warn">{problem}</p>}
          <Field id={id("name")} label="Name" error={e.name}><input id={id("name")} name="name" value={v.name} onChange={(ev) => set({ ...v, name: ev.target.value })} className="field" aria-invalid={!!e.name} aria-describedby={describedBy(id("name"), null, e.name)} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">{([["primaryColor", "Accent"], ["backgroundColor", "Background"], ["textColor", "Text"]] as const).map(([k, l]) => <Field key={k} id={id(k)} label={l} error={e[k]}>
            <span className="flex gap-2"><input type="color" aria-label={`${l} color picker`} value={/^#[0-9a-f]{6}$/i.test(v[k]) ? v[k] : "#000000"} onChange={(ev) => set({ ...v, [k]: ev.target.value.toUpperCase() })} className="h-11 w-11 shrink-0 cursor-pointer rounded-lg border border-line-strong bg-ink p-1" />
              <input id={id(k)} name={k} value={v[k]} onChange={(ev) => set({ ...v, [k]: ev.target.value })} className="field timecode" aria-invalid={!!e[k]} /></span></Field>)}</div>
          {ratio !== null && ratio < 4.5 && <p role="status" className="text-warn">Text on this background is hard to read ({ratio.toFixed(1)} to 1). Aim for at least 4.5 to 1.</p>}
          <Field id={id("openingLine")} label="Opening line"><input id={id("openingLine")} name="openingLine" maxLength={120} value={v.openingLine} onChange={(ev) => set({ ...v, openingLine: ev.target.value })} className="field" /></Field>
          <Choices label="Other openings" options={found?.openingLines} value={v.openingLine} pick={(openingLine) => set({ ...v, openingLine })} />
          <Field id={id("closingLine")} label="Closing line"><input id={id("closingLine")} name="closingLine" maxLength={120} value={v.closingLine} onChange={(ev) => set({ ...v, closingLine: ev.target.value })} className="field" /></Field>
          <Choices label="Other closings" options={found?.closingLines} value={v.closingLine} pick={(closingLine) => set({ ...v, closingLine })} />
          <Field id={id("logo")} label="Logo" hint={kit?.logoPath ? "A logo is saved. Choose a file to replace it." : "PNG, JPEG or WebP, up to 2 MB."} error={e.logo}><input id={id("logo")} name="logo" type="file" accept="image/png,image/jpeg,image/webp" className="field" aria-invalid={!!e.logo} aria-describedby={describedBy(id("logo"), true, e.logo)} /></Field>
          {found?.logo && <label className="flex items-center gap-3">
            <input type="checkbox" checked={useLogo} onChange={(ev) => setUseLogo(ev.target.checked)} />
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL read moments ago */}
            <img src={found.logo.dataUrl} alt="Suggested logo" className="size-10 rounded bg-white object-contain p-1" />
            <span>Use the logo from the website</span>
          </label>}
          {found?.logo && useLogo && <input type="hidden" name="logoUrl" value={found.logo.url} />}
        </div>
        <figure><div className="flex aspect-video flex-col justify-center rounded-xl border border-line px-[10%]" style={{ background: valid ? v.backgroundColor : "#000", color: valid ? v.textColor : "#fff" }}>{found?.logo && useLogo &&
          // eslint-disable-next-line @next/next/no-img-element -- a data URL read moments ago
          <img src={found.logo.dataUrl} alt="" className="mb-5 size-12 rounded-lg object-contain" />}<span className="mb-4 block h-1.5 w-14" style={{ background: v.primaryColor }} /><span className="text-3xl font-bold leading-tight">{v.openingLine || "Your opening line"}</span></div><figcaption className="mt-2 text-sm text-muted">A still preview. The finished opening is animated when you render.</figcaption></figure>
      </div>}
    </ActionForm>
  );
}

function Choices({ label, options, value, pick }: { label: string; options?: string[]; value: string; pick: (v: string) => void }) {
  const others = options?.filter((o) => o !== value) ?? [];
  if (!others.length) return null;
  return <div role="group" aria-label={label} className="-mt-3 flex flex-wrap gap-2">{others.map((o) =>
    <button key={o} type="button" onClick={() => pick(o)} className="rounded-md border border-line-strong px-2.5 py-1 text-left text-sm text-muted hover:bg-raised hover:text-text">{o}</button>)}</div>;
}
