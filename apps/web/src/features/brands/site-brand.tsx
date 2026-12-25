"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import type { BrandView } from "@/lib/projects";
import { proposeBrand } from "./actions";
import { LogoChoices, SiteFonts, Swatches } from "./choices";
import { brandSite, type Suggestion } from "./scan";

const FIELDS = [["primaryColor", "Accent"], ["backgroundColor", "Background"], ["textColor", "Text"]] as const;
type Colors = Record<(typeof FIELDS)[number][0], string>;

/**
 * On New video, reads the brand from the app's address and proposes it. Nothing is saved until
 * Continue, and a brand already saved for the site changes only if its box is ticked.
 */
export function SiteBrand({ brandKits }: { brandKits: BrandView[] }) {
  const [found, setFound] = useState<Suggestion | null>(null);
  const [colors, setColors] = useState<Colors>({ primaryColor: "#4C7DFF", backgroundColor: "#0F1216", textColor: "#F4F6FA" });
  const [use, setUse] = useState(false);
  const [update, setUpdate] = useState(false);
  const [logoAt, setLogoAt] = useState(0);
  const [useLogo, setUseLogo] = useState(true);
  const [problem, setProblem] = useState("");
  const [looking, look] = useTransition();
  const read = useRef("");

  const scan = useCallback((again = false) => {
    const address = (document.getElementById("applicationUrl") as HTMLInputElement | null)?.value.trim() ?? "";
    if (!address || (!again && address === read.current)) return;
    read.current = address;
    look(async () => {
      setProblem("");
      const r = await proposeBrand(address);
      if (read.current !== address) return;
      if (!r.ok) { setFound(null); setProblem(r.error); return; }
      const b = r.data;
      setFound(b); setLogoAt(0); setUpdate(false);
      // An unsure guess waits for the person to say yes.
      setUse(b.certain);
      setColors((now) => ({ primaryColor: b.accent ?? now.primaryColor, backgroundColor: b.background ?? now.backgroundColor, textColor: b.text ?? now.textColor }));
    });
  }, []);
  useEffect(() => {
    const field = document.getElementById("applicationUrl"), changed = () => scan();
    field?.addEventListener("change", changed);
    return () => field?.removeEventListener("change", changed);
  }, [scan]);

  const saved = found && brandKits.find((k) => k.website && brandSite(k.website) === brandSite(found.website));
  const differs = saved && found && (FIELDS.some(([k]) => saved[k].toUpperCase() !== colors[k].toUpperCase()));
  const logo = found?.logos[logoAt];
  const send = found && (saved ? use && { id: saved.id, update } : use && {});
  return (
    <section aria-labelledby="site-brand" className="space-y-4 rounded-xl border border-line p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="site-brand" className="font-semibold">Brand from your site</h2>
        <Button variant="secondary" disabled={looking} onClick={() => scan(true)}>{looking ? "Reading…" : found ? "Read again" : "Read my site's colors"}</Button>
      </div>
      {problem && <p role="alert" className="text-warn">{problem}</p>}
      {found && <>
        {saved && <p className="text-sm">You already have a brand for this site, <b>{saved.name}</b>. {differs ? "The site suggests different colors. Yours stay as they are unless you tick the update below." : "Its colors match the site."}</p>}
        {(!saved || differs) && <>
          <Swatches swatches={found.swatches} selected={colors.primaryColor} pick={(primaryColor) => setColors({ ...colors, primaryColor })} />
          {!found.certain && <p role="status" className="text-sm text-warn">Brag isn&apos;t sure which color is yours. Pick one, then tick the box below.</p>}
          <div className="grid gap-3 sm:grid-cols-3">{FIELDS.map(([k, label]) => <label key={k} className="text-sm"><span className="mb-1 block text-muted">{label}</span>
            <span className="flex items-center gap-2"><input type="color" value={colors[k].toLowerCase()} onChange={(e) => setColors({ ...colors, [k]: e.target.value.toUpperCase() })} className="h-9 w-11 cursor-pointer rounded border border-line-strong bg-ink p-1" /><span className="timecode">{colors[k]}</span></span></label>)}</div>
          {logo && !saved && <LogoChoices logos={found.logos} at={logoAt} pick={setLogoAt} use={useLogo} setUse={setUseLogo} />}
          <SiteFonts fonts={found.fonts} />
        </>}
        <label className="flex items-start gap-3"><input type="checkbox" checked={use} onChange={(e) => setUse(e.target.checked)} className="mt-1.5" /><span>{saved ? <>Use <b>{saved.name}</b> for this video</> : <>Save this as the brand <b>{found.name}</b> and use it for this video</>}<span className="block text-sm text-muted">A brand picked under More options is used instead.</span></span></label>
        {saved && differs && use && <label className="flex items-start gap-3"><input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} className="mt-1.5" /><span>Update the colors of <b>{saved.name}</b> to these<span className="block text-sm text-muted">Other videos using it will show the new colors when rendered again.</span></span></label>}
      </>}
      {send && found && <input type="hidden" name="siteBrand" value={JSON.stringify({ ...send, ...colors, name: found.name, website: found.website, openingLine: found.openingLines[0] ?? "", closingLine: found.closingLines[0] ?? "", logoUrl: useLogo && logo ? logo.url : "" })} />}
    </section>
  );
}
