"use client";
import { useRef, useState } from "react";
import { COMPANY_PROMPT } from "@/lib/company-prompt";
import { Button } from "./ui";

export function CompanyPrompt() {
  const [status, setStatus] = useState(""), box = useRef<HTMLTextAreaElement>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(COMPANY_PROMPT); setStatus("Copied"); }
    catch { box.current?.select(); setStatus("Press Ctrl+C or Command+C to copy the selected text."); }
  };
  return (
    <details className="panel mb-8 max-w-3xl p-5">
      <summary className="text-lg font-semibold">Let your AI gather this for you</summary>
      <p className="mt-3 text-muted">Paste this prompt into Claude or another AI. It collects your pitch, script, logo link and brand colors in the same shape as Brag&apos;s forms. Check what it finds before you use it.</p>
      <textarea ref={box} readOnly rows={10} value={COMPANY_PROMPT} aria-label="Prompt for your AI" className="field mt-4 text-sm" />
      <div className="mt-4 flex flex-wrap items-center gap-4"><Button variant="secondary" onClick={copy}>Copy prompt</Button><p role="status" className="text-ok">{status}</p></div>
    </details>
  );
}
