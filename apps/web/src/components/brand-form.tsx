"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveBrandKit } from "@/app/actions";
import { suggestFromWebsite } from "@/features/brands/actions";
import { contrast } from "@/features/brands/colors";
import { LogoChoices, SiteFonts, Swatches } from "@/features/brands/choices";
import type { Scan } from "@/features/brands/scan";
import type { BrandView } from "@/lib/projects";
import { ActionForm } from "./action-form";
import { Button, Field, describedBy } from "./ui";

const DEFAULTS = { primaryColor: "#4C7DFF", backgroundColor: "#0F1216", textColor: "#F4F6FA" };
/** The colors read from a website, as the form's fields. */
const siteFields = (b: Scan["brand"]) => ({ ...(b.accent && { primaryColor: b.accent }), ...(b.background && b.text && { backgroundColor: b.background, textColor: b.text }) });
export function BrandForm({ kit, defaultWebsite = "", autoSuggest = false, onScan }: { kit: BrandView | null; defaultWebsite?: string; autoSuggest?: boolean; onScan?: (s: Scan) => void }) {
  const [v, set] = useState({ name: kit?.name ?? "", website: kit?.website || defaultWebsite, primaryColor: kit?.primaryColor ?? DEFAULTS.primaryColor, backgroundColor: kit?.backgroundColor ?? DEFAULTS.backgroundColor, textColor: kit?.textColor ?? DEFAULTS.textColor, openingLine: kit?.openingLine ?? "", closingLine: kit?.closingLine ?? "" });
  const [found, setFound] = useState<Scan["brand"] | null>(null);
  const [useLogo, setUseLogo] = useState(true);
  const [logoAt, setLogoAt] = useState(0);
  const [problem, setProblem] = useState("");
  const [looking, look] = useTransition();
  // Fills only what's still empty, so nothing the person typed is replaced.
  const suggest = (quiet = false) => look(async () => {
    setProblem("");
    const r = await suggestFromWebsite(v.website);
    if (!r.ok) { if (!quiet) setProblem(r.error); return; }
    const b = r.data.brand;
    setFound(b); setLogoAt(0); setUseLogo(!kit?.logoPath); onScan?.(r.data);
    set((now) => {
      // A new brand starts from the site's colors, unless the person has already picked some.
      const untouched = !kit && (Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]).every((k) => now[k] === DEFAULTS[k]);
      return { ...now, name: now.name || b.name, openingLine: now.openingLine || (b.openingLines[0] ?? ""), closingLine: now.closingLine || (b.closingLines[0] ?? ""), ...(untouched && siteFields(b)) };
    });
  });
  const asked = useRef(false);
  useEffect(() => { if (autoSuggest && !asked.current) { asked.current = true; suggest(true); } });
  const id = (n: string) => `${kit?.id ?? "new"}-${n}`;
  const valid = [v.primaryColor, v.backgroundColor, v.textColor].every((c) => /^#[0-9a-f]{6}$/i.test(c));
  const ratio = valid ? contrast(v.backgroundColor, v.textColor) : null;
  const site = Object.entries(found ? siteFields(found) : {}) as [keyof typeof DEFAULTS, string][];
  const matches = site.every(([k, c]) => v[k].toUpperCase() === c);
  const logo = found?.logos[logoAt];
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
          {found && found.swatches.length > 0 && <div className="-mt-2 space-y-2">
            <Swatches swatches={found.swatches} selected={v.primaryColor} pick={(primaryColor) => set({ ...v, primaryColor })} />
            <p role="status" className="text-sm text-muted">{found.certain ? "Colors from the website. Click one to use it as the accent, then save." : "Brag isn't sure which color is yours. Click one to use it as the accent."}</p>
            {!matches && <Button variant="secondary" onClick={() => set((now) => ({ ...now, ...Object.fromEntries(site) }))}>Use the website&apos;s colors</Button>}
          </div>}
          {found && <SiteFonts fonts={found.fonts} />}
          {ratio !== null && ratio < 4.5 && <p role="status" className="text-warn">Text on this background is hard to read ({ratio.toFixed(1)} to 1). Aim for at least 4.5 to 1.</p>}
          <Field id={id("openingLine")} label="Opening line"><input id={id("openingLine")} name="openingLine" maxLength={120} value={v.openingLine} onChange={(ev) => set({ ...v, openingLine: ev.target.value })} className="field" /></Field>
          <Choices label="Other openings" options={found?.openingLines} value={v.openingLine} pick={(openingLine) => set({ ...v, openingLine })} />
          <Field id={id("closingLine")} label="Closing line"><input id={id("closingLine")} name="closingLine" maxLength={120} value={v.closingLine} onChange={(ev) => set({ ...v, closingLine: ev.target.value })} className="field" /></Field>
          <Choices label="Other closings" options={found?.closingLines} value={v.closingLine} pick={(closingLine) => set({ ...v, closingLine })} />
          <Field id={id("logo")} label="Logo" hint={kit?.logoPath ? "A logo is saved. Choose a file to replace it." : "PNG, JPEG or WebP, up to 2 MB."} error={e.logo}><input id={id("logo")} name="logo" type="file" accept="image/png,image/jpeg,image/webp" className="field" aria-invalid={!!e.logo} aria-describedby={describedBy(id("logo"), true, e.logo)} /></Field>
          {found && logo && <LogoChoices logos={found.logos} at={logoAt} pick={setLogoAt} use={useLogo} setUse={setUseLogo} />}
          {logo && useLogo && <input type="hidden" name="logoUrl" value={logo.url} />}
        </div>
        <figure><div className="flex aspect-video flex-col justify-center rounded-xl border border-line px-[10%]" style={{ background: valid ? v.backgroundColor : "#000", color: valid ? v.textColor : "#fff" }}>{logo && useLogo &&
          // eslint-disable-next-line @next/next/no-img-element -- a data URL read moments ago
          <img src={logo.dataUrl} alt="" className="mb-5 size-12 rounded-lg object-contain" />}<span className="mb-4 block h-1.5 w-14" style={{ background: v.primaryColor }} /><span className="text-3xl font-bold leading-tight">{v.openingLine || "Your opening line"}</span></div><figcaption className="mt-2 text-sm text-muted">A still preview. The finished opening is animated when you render.</figcaption></figure>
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
