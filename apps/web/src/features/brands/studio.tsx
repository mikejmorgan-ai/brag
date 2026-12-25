"use client";
import { useEffect, useState, useTransition } from "react";
import { Button, Notice } from "@/components/ui";
import { BrandForm } from "@/components/brand-form";
import { addBrands, previewCompanies } from "./actions";
import type { Company, Scan } from "./scan";

const host = (u: string) => new URL(u).hostname.replace(/^www\./, "");

/** The new-brand form, plus the companies found on the website it was suggested from. */
export function NewBrand({ formKey, defaultWebsite, autoSuggest, saved, open }: { formKey: string; defaultWebsite: string; autoSuggest: boolean; saved: string[]; open: boolean }) {
  const [scan, setScan] = useState<Scan | null>(null);
  return (
    <>
      {scan && scan.portfolio.length > 0 && <Portfolio key={scan.brand.website} owner={scan.brand.name} companies={scan.portfolio} saved={saved} />}
      <details className="panel px-6 py-5" open={open}><summary className="text-lg font-semibold">New brand</summary>
        <div className="mt-6"><BrandForm key={formKey} kit={null} defaultWebsite={defaultWebsite} autoSuggest={autoSuggest} onScan={setScan} /></div></details>
    </>
  );
}

function Portfolio({ owner, companies, saved }: { owner: string; companies: Company[]; saved: string[] }) {
  const fresh = companies.filter((c) => !saved.includes(host(c.website)));
  const [shown, setShown] = useState(10);
  const [picked, setPicked] = useState<string[]>([]);
  const [logos, setLogos] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [adding, startAdding] = useTransition();
  const [loading, startLoading] = useTransition();

  // Logos for each screenful as it appears.
  const batch = fresh.slice(shown - 10, shown).map((c) => c.website).join(" ");
  useEffect(() => {
    if (batch) startLoading(async () => {
      const r = await previewCompanies(batch.split(" "));
      if (r.ok) setLogos((l) => ({ ...l, ...Object.fromEntries(r.data.flatMap((b) => (b.logo ? [[b.website, b.logo.dataUrl]] : []))) }));
    });
  }, [batch]);
  if (!fresh.length) return null;
  const visible = fresh.slice(0, shown);
  return (
    <section className="panel px-6 py-5" aria-labelledby="portfolio-title">
      <h2 id="portfolio-title" className="text-lg font-semibold">Make videos for your portfolio?</h2>
      <p className="mt-1 text-muted">{owner} lists {companies.length} companies on its website. Pick the ones to add as brands, up to 10 at a time.</p>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{visible.map((c) => {
        const on = picked.includes(c.website);
        return <li key={c.website}><label className="flex cursor-pointer items-center gap-3 rounded-lg border border-line px-3 py-2.5 hover:bg-raised">
          <input type="checkbox" checked={on} disabled={!on && picked.length >= 10} onChange={() => setPicked(on ? picked.filter((w) => w !== c.website) : [...picked, c.website])} />
          {logos[c.website]
            // eslint-disable-next-line @next/next/no-img-element -- a data URL read moments ago
            ? <img src={logos[c.website]} alt="" className="size-8 shrink-0 rounded bg-white object-contain p-0.5" />
            : <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded bg-raised font-semibold">{c.name.charAt(0)}</span>}
          <span className="min-w-0"><span className="block truncate font-medium">{c.name}</span><span className="block truncate text-sm text-muted">{host(c.website)}</span></span>
        </label></li>;
      })}</ul>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button disabled={!picked.length || adding} onClick={() => startAdding(async () => {
          const r = await addBrands(fresh.filter((c) => picked.includes(c.website)));
          setMessage(r.ok ? { ok: true, text: r.message ?? "Added" } : { ok: false, text: r.error });
          if (r.ok) setPicked([]);
        })}>{adding ? "Adding…" : picked.length === 1 ? "Add 1 brand" : picked.length ? `Add ${picked.length} brands` : "Add brands"}</Button>
        <Button variant="secondary" onClick={() => setPicked(visible.slice(0, 10).map((c) => c.website))}>Select first 10</Button>
        {shown < fresh.length && <Button variant="quiet" onClick={() => setShown(shown + 10)}>Show more ({fresh.length - shown})</Button>}
        {loading && <p role="status" className="text-sm text-muted">Loading logos…</p>}
        {message?.ok && <p role="status" className="text-ok">{message.text}</p>}
      </div>
      {message && !message.ok && <div className="mt-4"><Notice tone="error" title={message.text} /></div>}
    </section>
  );
}
