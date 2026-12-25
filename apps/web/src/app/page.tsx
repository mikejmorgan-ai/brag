import Link from "next/link";
import { Logo } from "@/components/logo";
import { buttonClass } from "@/components/ui";

const STEPS = [
  ["Enter your app's address", "Brag looks at your public pages and drafts an outline and script. If your app needs a login, describe the workflow instead."],
  ["Follow the cues", "Record your own screen one scene at a time. Brag shows what to do and when, and you can redo any scene."],
  ["Get the finished video", "Brag adds an AI voice, zooms, captions and your branding. Download it and use it anywhere."],
] as const;
export default function Home() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-6">
      <header className="flex items-center justify-between gap-4 py-6"><Logo parent /><Link href="/login" className={buttonClass("quiet")}>Sign in</Link></header>
      <main id="main" className="flex-1 pb-20">
        <section className="py-20 sm:py-28">
          <h1 className="max-w-4xl text-[2.75rem] font-bold leading-[1.05] tracking-[-0.035em] sm:text-7xl">Your app. Its best story. <span className="text-accent">Automatically.</span></h1>
          <p className="mt-7 max-w-xl text-lg text-muted">A free walkthrough video for your SaaS. Follow a guided script, record your screen, and Brag handles the voice and the edit.</p>
          <div className="mt-9 flex flex-wrap items-center gap-4"><Link href="/signup" className={buttonClass()}>Make your video</Link><span className="text-muted">Free, with a daily limit</span></div>
        </section>
        <ol className="grid gap-10 border-t border-line pt-10 md:grid-cols-3">
          {STEPS.map(([t, d], i) => <li key={t}><span className="timecode text-accent">{i + 1}</span><h2 className="mt-2 text-xl font-semibold">{t}</h2><p className="mt-2 text-muted">{d}</p></li>)}
        </ol>
        <section className="mt-20 grid gap-6 rounded-xl border border-line bg-panel p-8 md:grid-cols-[1fr_auto] md:items-center">
          <div><h2 className="text-2xl font-semibold">Looking for funding?</h2><p className="mt-2 max-w-2xl text-muted">You can send your finished video to AI Venture Holdings for funding review. It&apos;s optional, and we only see a video if you submit it. Submitting doesn&apos;t guarantee funding or a meeting.</p></div>
          <a href="https://aiventureholdings.com" className={buttonClass("secondary")}>About AI Venture Holdings</a>
        </section>
      </main>
      <footer className="flex flex-wrap justify-between gap-4 border-t border-line py-6 text-sm text-muted"><span>Built by <a className="underline underline-offset-4 hover:text-text" href="https://aiventureholdings.com" target="_blank" rel="noopener">AI Venture Holdings</a> LLC</span><a className="underline underline-offset-4 hover:text-text" href="https://aiventureholdings.com">aiventureholdings.com</a></footer>
    </div>
  );
}
