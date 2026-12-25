"use client";
import { ActionForm } from "@/components/action-form";
import { describedBy, Field } from "@/components/ui";
import { saveLinks } from "./actions";
import type { ReferenceLink } from "./links";

export function LinksForm({ projectId, links }: { projectId: string; links: ReferenceLink[] }) {
  const marketing = links.find((l) => l.kind === "marketing")?.url ?? "", others = links.filter((l) => l.kind === "link").map((l) => l.url).join("\n");
  return (
    <section className="panel p-6" aria-labelledby="links">
      <h2 id="links" className="text-xl font-semibold">Links about your product</h2>
      <p className="mt-2 max-w-2xl text-muted">Optional. Brag reads these pages for your wording and facts when it writes the script. It doesn&apos;t record them.</p>
      <ActionForm action={saveLinks.bind(null, projectId)} submit="Save and read links">
        {(e) => <div className="mt-5 max-w-xl space-y-5">
          <Field id="marketingUrl" label="Marketing website" error={e.marketingUrl}>
            <input id="marketingUrl" name="marketingUrl" className="field" inputMode="url" placeholder="https://example.com" defaultValue={marketing} aria-invalid={!!e.marketingUrl} aria-describedby={describedBy("marketingUrl", false, e.marketingUrl)} />
          </Field>
          <Field id="helpfulLinks" label="Other helpful links" hint="Pricing, help pages, a press article. Paste links, or text that has links in it." error={e.helpfulLinks}>
            <textarea id="helpfulLinks" name="helpfulLinks" rows={3} className="field" defaultValue={others} aria-invalid={!!e.helpfulLinks} aria-describedby={describedBy("helpfulLinks", true, e.helpfulLinks)} />
          </Field>
        </div>}
      </ActionForm>
      {links.length > 0 && <ul className="mt-5 space-y-1.5 text-sm" aria-label="Links Brag has read">{links.map((l) => <li key={l.url} className="break-all">
        <span className={l.text ? "text-ok" : "text-warn"}>{l.text ? "Read" : "Couldn't read"}</span> <span className="text-muted">{l.title ? `${l.title}, ` : ""}{l.url}</span></li>)}</ul>}
    </section>
  );
}
