"use client";
import { useState } from "react";
import { BRIEF_LIMITS } from "@brag/contracts";
import { Button, Field, Notice } from "@/components/ui";
import { parseBrief, type Imported } from "./parse";
import { COMPANY_PROMPT } from "./prompt";

export function CompanyBrief({ onImport }: { onImport: (imported: Imported, source: string) => void }) {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<boolean | null>(null);
  const [result, setResult] = useState<{ ok: boolean; title: string; detail?: string } | null>(null);

  const copy = async () => {
    try { await navigator.clipboard.writeText(COMPANY_PROMPT); setCopied(true); } catch { setCopied(false); }
  };
  const read = (source: string) => {
    const value = source.trim().slice(0, BRIEF_LIMITS.sourceBrief);
    const found = parseBrief(value);
    if (!found.applicationUrl && !found.primaryWorkflow && !found.scenes.length)
      return setResult({ ok: false, title: "Brag couldn't find the headings in that.", detail: "Paste your AI's whole answer, with the headings from the prompt, such as PROJECT and BRAND KIT." });
    onImport(found, value);
    const got = [found.applicationUrl || found.primaryWorkflow ? "the project details" : "", found.brand ? "your brand kit" : "", found.scenes.length ? `a ${found.scenes.length}-scene script` : ""].filter(Boolean).join(", ");
    setResult({ ok: true, title: `Filled in ${got}. Check the form below, then continue.`, detail: [
      found.unknown.length ? `Your AI couldn't confirm: ${found.unknown.join(", ")}.` : "",
      found.brand?.logoUrl ? `Logo: save ${found.brand.logoUrl} and add it on the Brand kit page.` : "",
    ].filter(Boolean).join(" ") || undefined });
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 200_000 || !/\.(txt|md|markdown)$/i.test(file.name)) return setResult({ ok: false, title: "Use a .txt or .md file, or paste the text instead." });
    const value = await file.text();
    setText(value);
    read(value);
  };

  return (
    <section aria-labelledby="ai-brief" className="panel mb-10 max-w-3xl space-y-5 p-6">
      <div>
        <h2 id="ai-brief" className="text-lg font-semibold">Start with your own AI (optional, better videos)</h2>
        <p className="mt-1 text-muted">Copy this prompt into ChatGPT, Claude or any AI that knows your product. Bring its answer back here and Brag fills in the form and drafts the script.</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={copy}>Copy the prompt</Button>
        {copied !== null && <p role="status" className={copied ? "text-ok" : "text-warn"}>{copied ? "Copied. Paste it into your AI." : "Couldn't copy. Open the prompt below and copy it by hand."}</p>}
      </div>
      <details><summary className="font-medium text-muted">See the prompt</summary>
        <textarea readOnly aria-label="The prompt" rows={12} className="field mt-3 text-sm" value={COMPANY_PROMPT} onFocus={(e) => e.currentTarget.select()} /></details>
      <Field id="aiAnswer" label="Paste your AI's answer">
        <textarea id="aiAnswer" rows={5} className="field" value={text} maxLength={BRIEF_LIMITS.sourceBrief} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="secondary" disabled={!text.trim()} onClick={() => read(text)}>Fill in the form</Button>
        <label className="text-muted">or upload it <input type="file" aria-label="Upload your AI's answer" accept=".txt,.md,.markdown,text/plain,text/markdown" className="ml-2 text-sm" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
      </div>
      {result && <Notice tone={result.ok ? "success" : "error"} title={result.title}>{result.detail}</Notice>}
    </section>
  );
}
