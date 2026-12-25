"use client";
import type { Swatch } from "./colors";
import type { Logo } from "./scan";

/** The colors found on a website, each with its exact value. Clicking one picks it as the accent. */
export function Swatches({ swatches, selected, pick }: { swatches: Swatch[]; selected: string; pick: (hex: string) => void }) {
  return <div role="group" aria-label="Colors from the website" className="flex flex-wrap gap-2">{swatches.map((s) =>
    <button key={s.hex} type="button" onClick={() => pick(s.hex)} aria-pressed={selected.toUpperCase() === s.hex} className="flex items-center gap-2 rounded-md border border-line-strong py-1 pl-1 pr-2.5 text-left text-sm aria-pressed:border-text hover:bg-raised">
      <span aria-hidden className="size-7 rounded border border-line" style={{ background: s.hex }} />
      <span><span className="block text-muted">{s.role}</span><span className="timecode">{s.hex}</span></span></button>)}</div>;
}

export function SiteFonts({ fonts }: { fonts: string[] }) {
  return fonts.length ? <p className="text-sm text-muted">The site uses {fonts.join(", ")}. Videos are set in Inter for now.</p> : null;
}

export function LogoChoices({ logos, at, pick, use, setUse }: { logos: Logo[]; at: number; pick: (i: number) => void; use: boolean; setUse: (v: boolean) => void }) {
  return <div className="space-y-2">
    <label className="flex items-center gap-3"><input type="checkbox" checked={use} onChange={(e) => setUse(e.target.checked)} /><span>Use a logo from the website</span></label>
    <div role="group" aria-label="Logo" className="flex flex-wrap gap-2">{logos.map((l, i) =>
      <button key={l.url} type="button" aria-label={`Logo ${i + 1}`} aria-pressed={use && i === at} onClick={() => { pick(i); setUse(true); }} className="rounded-lg border border-line-strong bg-white p-1.5 aria-pressed:outline-2 aria-pressed:outline-offset-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- a data URL read moments ago */}
        <img src={l.dataUrl} alt="" className="size-10 object-contain" /></button>)}</div>
  </div>;
}
